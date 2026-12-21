"""Two-stage detector: YOLO26n.onnx (person/back-view) + SCRFD-10G.onnx (preferred) / YuNet.onnx fallback."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from engine.config import detect_onnx_providers, get_models_dir

logger = logging.getLogger(__name__)


@dataclass
class PersonDetection:
    bbox: tuple[int, int, int, int]
    confidence: float


@dataclass
class FaceDetection:
    bbox: tuple[int, int, int, int]
    confidence: float
    landmarks: np.ndarray  # shape (5, 2)
    raw_row: np.ndarray    # shape (15,) expected by cv2.FaceRecognizerSF.alignCrop


def is_partial_face(
    face: FaceDetection,
    frame_shape: tuple[int, ...],
    edge_margin: int = 8,
) -> bool:
    """Return True when a face is clipped by frame borders or has compressed half-face geometry."""
    h, w = frame_shape[:2]
    x1, y1, x2, y2 = face.bbox
    bw = max(1, x2 - x1)
    bh = max(1, y2 - y1)

    if x1 <= edge_margin or y1 <= edge_margin or x2 >= w - edge_margin or y2 >= h - edge_margin:
        return True

    # Mouth corners are landmarks[3] and landmarks[4] in 5-point output
    if face.landmarks is not None and face.landmarks.shape[0] >= 5:
        for idx in (3, 4):
            lx, ly = float(face.landmarks[idx, 0]), float(face.landmarks[idx, 1])
            if lx <= edge_margin or lx >= w - edge_margin or ly <= edge_margin or ly >= h - edge_margin:
                return True

    # Classic bottom/top cut-off half-face has height significantly shorter than width
    if (float(bh) / float(bw)) < 0.75:
        return True
    return False


def _letterbox(
    image: np.ndarray,
    new_shape: int = 640,
    color: tuple[int, int, int] = (114, 114, 114),
) -> tuple[np.ndarray, float, float, float]:
    h, w = image.shape[:2]
    scale = min(new_shape / float(h), new_shape / float(w))
    new_w = int(round(w * scale))
    new_h = int(round(h * scale))
    resized = cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    pad_w = (new_shape - new_w) / 2.0
    pad_h = (new_shape - new_h) / 2.0
    top, bottom = int(round(pad_h - 0.1)), int(round(pad_h + 0.1))
    left, right = int(round(pad_w - 0.1)), int(round(pad_w + 0.1))
    padded = cv2.copyMakeBorder(resized, top, bottom, left, right, cv2.BORDER_CONSTANT, value=color)
    return padded, scale, pad_w, pad_h


def _distance2bbox(points: np.ndarray, distance: np.ndarray) -> np.ndarray:
    x1 = points[:, 0] - distance[:, 0]
    y1 = points[:, 1] - distance[:, 1]
    x2 = points[:, 0] + distance[:, 2]
    y2 = points[:, 1] + distance[:, 3]
    return np.stack([x1, y1, x2, y2], axis=-1)


def _distance2kps(points: np.ndarray, distance: np.ndarray) -> np.ndarray:
    preds = []
    for i in range(0, distance.shape[1], 2):
        px = points[:, i % 2] + distance[:, i]
        py = points[:, i % 2 + 1] + distance[:, i + 1]
        preds.append(px)
        preds.append(py)
    return np.stack(preds, axis=-1)


class PersonFaceDetector:
    """Runs YOLO26n person pre-check and SCRFD-10G (preferred) / YuNet (fallback) 5-point face detector."""

    YOLO_INPUT_SIZE = 640
    SCRFD_STRIDES = (8, 16, 32)

    def __init__(
        self,
        models_dir: Path | None = None,
        person_conf: float = 0.45,
        face_conf: float = 0.35,
        enable_gpu: bool = True,
    ) -> None:
        self.models_dir = Path(models_dir) if models_dir else get_models_dir()
        self.person_conf = person_conf
        self.face_conf = face_conf
        self.enable_gpu = enable_gpu
        self.providers = detect_onnx_providers(enable_gpu=enable_gpu, model_kind="yolo")
        self._yolo_session: ort.InferenceSession | None = None
        self._yolo_input_name: str = ""
        self._scrfd_session: ort.InferenceSession | None = None
        self._scrfd_input_name: str = ""
        self._scrfd_input_size: tuple[int, int] = (480, 480)
        self._scrfd_anchor_cache: dict[tuple[int, int, int], np.ndarray] = {}
        self._yunet: cv2.FaceDetectorYN | None = None
        self._yunet_input_size: tuple[int, int] = (0, 0)
        self.face_detector_name: str = "none"
        self.active_providers: list[str] = ["CPUExecutionProvider"]
        self._load_models()

    def reload_providers(self, enable_gpu: bool) -> None:
        if enable_gpu == self.enable_gpu:
            return
        self.enable_gpu = enable_gpu
        self.providers = detect_onnx_providers(enable_gpu=enable_gpu, model_kind="yolo")
        self._yolo_session = None
        self._scrfd_session = None
        self._yunet = None
        self._scrfd_anchor_cache.clear()
        self._load_models()

    def _make_session_options(self, providers: list[object] | None = None) -> ort.SessionOptions:
        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        opts.log_severity_level = 3  # silence noisy shape-hint warnings
        opts.intra_op_num_threads = min(4, os.cpu_count() or 4)
        if providers and any(p == "DmlExecutionProvider" or (isinstance(p, tuple) and p[0] == "DmlExecutionProvider") for p in providers):
            opts.enable_mem_pattern = False
            opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        return opts

    def _merge_active_providers(self, session_providers: list[str]) -> None:
        merged = list(self.active_providers)
        if merged == ["CPUExecutionProvider"] and any(p != "CPUExecutionProvider" for p in session_providers):
            merged = []
        for p in session_providers:
            if p not in merged:
                merged.append(p)
        if "CPUExecutionProvider" not in merged:
            merged.append("CPUExecutionProvider")
        self.active_providers = merged

    def _load_models(self) -> None:
        self.active_providers = ["CPUExecutionProvider"]
        yolo_path = self.models_dir / "yolo26n.onnx"
        if yolo_path.exists():
            yolo_providers = detect_onnx_providers(enable_gpu=self.enable_gpu, model_kind="yolo")
            sess_opts = self._make_session_options(yolo_providers)
            try:
                yolo_sess = ort.InferenceSession(
                    str(yolo_path), sess_options=sess_opts, providers=yolo_providers
                )
                yolo_inp_name = yolo_sess.get_inputs()[0].name
                if any(p != "CPUExecutionProvider" for p in yolo_sess.get_providers()):
                    dummy_yolo = np.zeros((1, 3, self.YOLO_INPUT_SIZE, self.YOLO_INPUT_SIZE), dtype=np.float32)
                    yolo_sess.run(None, {yolo_inp_name: dummy_yolo})
                self._yolo_session = yolo_sess
                self._yolo_input_name = yolo_inp_name
            except Exception as exc:
                logger.warning("Preferred providers %s failed for YOLO26n (%s); falling back to CPU", yolo_providers, exc)
                self._yolo_session = ort.InferenceSession(
                    str(yolo_path), sess_options=self._make_session_options(["CPUExecutionProvider"]), providers=["CPUExecutionProvider"]
                )
                self._yolo_input_name = self._yolo_session.get_inputs()[0].name
            self._merge_active_providers(list(self._yolo_session.get_providers()))
            logger.info("Loaded YOLO26n ONNX with providers=%s", self._yolo_session.get_providers())
        else:
            logger.warning("YOLO26n model not found at %s", yolo_path)

        # Prefer InsightFace SCRFD-10G (native 5-point match for ArcFace w600k_r50)
        scrfd_path = self.models_dir / "scrfd_10g.onnx"
        if scrfd_path.exists():
            try:
                scrfd_providers = detect_onnx_providers(enable_gpu=self.enable_gpu, model_kind="scrfd")
                sess_opts = self._make_session_options(scrfd_providers)
                try:
                    sess = ort.InferenceSession(
                        str(scrfd_path), sess_options=sess_opts, providers=scrfd_providers
                    )
                    inp = sess.get_inputs()[0]
                    shape = inp.shape
                    if (
                        len(shape) == 4
                        and isinstance(shape[2], int)
                        and isinstance(shape[3], int)
                        and shape[2] > 0
                        and shape[3] > 0
                    ):
                        target_size = (int(shape[3]), int(shape[2]))
                    else:
                        # DirectML requires 640x640 to satisfy SCRFD's static reshape anchors;
                        # CPU keeps 480x480 for higher throughput with strong corner recall.
                        uses_dml = "DmlExecutionProvider" in sess.get_providers()
                        target_size = (640, 640) if uses_dml else (480, 480)
                    if any(p != "CPUExecutionProvider" for p in sess.get_providers()):
                        dummy_scrfd = np.zeros((1, 3, target_size[1], target_size[0]), dtype=np.float32)
                        sess.run(None, {inp.name: dummy_scrfd})
                    self._scrfd_input_name = inp.name
                    self._scrfd_input_size = target_size
                except Exception as exc:
                    logger.warning("Preferred providers %s failed for SCRFD-10G (%s); using CPU", scrfd_providers, exc)
                    sess = ort.InferenceSession(
                        str(scrfd_path), sess_options=self._make_session_options(["CPUExecutionProvider"]), providers=["CPUExecutionProvider"]
                    )
                    inp = sess.get_inputs()[0]
                    self._scrfd_input_name = inp.name
                    shape = inp.shape
                    if (
                        len(shape) == 4
                        and isinstance(shape[2], int)
                        and isinstance(shape[3], int)
                        and shape[2] > 0
                        and shape[3] > 0
                    ):
                        self._scrfd_input_size = (int(shape[3]), int(shape[2]))
                    else:
                        self._scrfd_input_size = (480, 480)
                self._scrfd_session = sess
                self.face_detector_name = "scrfd_10g"
                self._merge_active_providers(list(sess.get_providers()))
                logger.info(
                    "Loaded SCRFD-10G ONNX input=%s providers=%s",
                    self._scrfd_input_size,
                    sess.get_providers(),
                )
            except Exception as exc:
                logger.warning("Failed to load SCRFD-10G (%s); falling back to YuNet", exc)

        # Load YuNet as fallback if SCRFD-10G is unavailable
        yunet_path = self.models_dir / "face_detection_yunet.onnx"
        if self._scrfd_session is None and yunet_path.exists():
            self._yunet = cv2.FaceDetectorYN.create(
                str(yunet_path),
                "",
                (320, 320),
                score_threshold=self.face_conf,
                nms_threshold=0.3,
                top_k=5000,
                backend_id=cv2.dnn.DNN_BACKEND_OPENCV,
                target_id=cv2.dnn.DNN_TARGET_CPU,
            )
            self._yunet_input_size = (320, 320)
            self.face_detector_name = "yunet"
            logger.info("Loaded YuNet fallback face detector from %s", yunet_path)
        elif self._scrfd_session is None:
            logger.warning("Neither SCRFD-10G nor YuNet model found in %s", self.models_dir)

    @property
    def is_ready(self) -> bool:
        return self._scrfd_session is not None or self._yunet is not None

    @property
    def yolo_ready(self) -> bool:
        return self._yolo_session is not None

    def _get_anchor_centers(self, grid_h: int, grid_w: int, stride: int, num_anchors: int) -> np.ndarray:
        key = (grid_h, grid_w, stride * 10 + num_anchors)
        cached = self._scrfd_anchor_cache.get(key)
        if cached is not None:
            return cached
        centers = np.stack(np.mgrid[:grid_h, :grid_w][::-1], axis=-1).astype(np.float32)
        centers = (centers * stride).reshape((-1, 2))
        if num_anchors > 1:
            centers = np.stack([centers] * num_anchors, axis=1).reshape((-1, 2))
        self._scrfd_anchor_cache[key] = centers
        return centers

    def _detect_faces_scrfd(self, frame: np.ndarray) -> list[FaceDetection]:
        assert self._scrfd_session is not None
        orig_h, orig_w = frame.shape[:2]
        in_w, in_h = self._scrfd_input_size

        im_ratio = float(orig_h) / float(orig_w)
        model_ratio = float(in_h) / float(in_w)
        if im_ratio > model_ratio:
            new_h = in_h
            new_w = int(round(new_h / im_ratio))
        else:
            new_w = in_w
            new_h = int(round(new_w * im_ratio))
        det_scale = float(new_h) / float(orig_h)
        resized = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        canvas = np.zeros((in_h, in_w, 3), dtype=np.uint8)
        canvas[:new_h, :new_w, :] = resized

        rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB)
        blob = ((rgb.astype(np.float32) - 127.5) / 128.0).transpose(2, 0, 1)[None, ...]
        outputs = self._scrfd_session.run(None, {self._scrfd_input_name: blob})

        # Group the 9 SCRFD outputs by last dimension: 1 (scores), 4 (bbox), 10 (5 landmarks)
        score_outs: list[np.ndarray] = []
        bbox_outs: list[np.ndarray] = []
        kps_outs: list[np.ndarray] = []
        for out in outputs:
            arr = np.asarray(out)
            if arr.ndim == 3:
                arr = arr[0]
            if arr.ndim != 2:
                continue
            if arr.shape[1] == 1:
                score_outs.append(arr)
            elif arr.shape[1] == 4:
                bbox_outs.append(arr)
            elif arr.shape[1] == 10:
                kps_outs.append(arr)

        if len(score_outs) != 3 or len(bbox_outs) != 3 or len(kps_outs) != 3:
            logger.warning("Unexpected SCRFD output layout: %s", [np.asarray(o).shape for o in outputs])
            return []

        # Sort descending by anchor count so stride 8 -> 16 -> 32 align cleanly
        score_outs.sort(key=lambda a: a.shape[0], reverse=True)
        bbox_outs.sort(key=lambda a: a.shape[0], reverse=True)
        kps_outs.sort(key=lambda a: a.shape[0], reverse=True)

        all_boxes: list[np.ndarray] = []
        all_scores: list[np.ndarray] = []
        all_kps: list[np.ndarray] = []
        for idx, stride in enumerate(self.SCRFD_STRIDES):
            scores = score_outs[idx].reshape(-1)
            bbox_preds = bbox_outs[idx] * stride
            kps_preds = kps_outs[idx] * stride
            grid_h = in_h // stride
            grid_w = in_w // stride
            num_anchors = max(1, scores.shape[0] // max(1, grid_h * grid_w))
            anchors = self._get_anchor_centers(grid_h, grid_w, stride, num_anchors)
            if anchors.shape[0] != scores.shape[0]:
                continue

            pos = np.where(scores >= self.face_conf)[0]
            if pos.size == 0:
                continue

            boxes = _distance2bbox(anchors[pos], bbox_preds[pos]) / det_scale
            kps = (_distance2kps(anchors[pos], kps_preds[pos]) / det_scale).reshape((-1, 5, 2))
            all_boxes.append(boxes)
            all_scores.append(scores[pos])
            all_kps.append(kps)

        if not all_boxes:
            return []

        boxes_arr = np.vstack(all_boxes)
        scores_arr = np.concatenate(all_scores)
        kps_arr = np.vstack(all_kps)

        # OpenCV NMS uses [x, y, w, h]
        nms_boxes = [
            [float(b[0]), float(b[1]), float(b[2] - b[0]), float(b[3] - b[1])]
            for b in boxes_arr
        ]
        keep = cv2.dnn.NMSBoxes(nms_boxes, scores_arr.tolist(), self.face_conf, 0.40)
        if len(keep) == 0:
            return []

        results: list[FaceDetection] = []
        for idx in np.asarray(keep).reshape(-1):
            bx1, by1, bx2, by2 = boxes_arr[int(idx)]
            x1 = max(0, min(orig_w, int(round(float(bx1)))))
            y1 = max(0, min(orig_h, int(round(float(by1)))))
            x2 = max(0, min(orig_w, int(round(float(bx2)))))
            y2 = max(0, min(orig_h, int(round(float(by2)))))
            if x2 <= x1 + 4 or y2 <= y1 + 4:
                continue
            lm = kps_arr[int(idx)].astype(np.float32)
            conf = float(scores_arr[int(idx)])
            raw_row = np.zeros(15, dtype=np.float32)
            raw_row[0:4] = [x1, y1, x2 - x1, y2 - y1]
            raw_row[4:14] = lm.reshape(-1)
            raw_row[14] = conf
            results.append(FaceDetection(bbox=(x1, y1, x2, y2), confidence=conf, landmarks=lm, raw_row=raw_row))
        return results

    def detect_persons(self, frame: np.ndarray) -> list[PersonDetection]:
        if self._yolo_session is None or frame is None or frame.size == 0:
            return []

        h, w = frame.shape[:2]
        padded, scale, pad_w, pad_h = _letterbox(frame, self.YOLO_INPUT_SIZE)
        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
        blob = np.transpose(rgb.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]

        outputs = self._yolo_session.run(None, {self._yolo_input_name: blob})
        if not outputs:
            return []
        raw = np.asarray(outputs[0])
        if raw.ndim == 3:
            raw = raw[0]

        results: list[PersonDetection] = []
        # Auto-detect output layout:
        # Case A: YOLO26 end-to-end NMS-free shape (N, 6) => [x1, y1, x2, y2, conf, class_id]
        if raw.ndim == 2 and raw.shape[1] == 6:
            for row in raw:
                conf = float(row[4])
                cls_id = int(round(float(row[5])))
                if cls_id != 0 or conf < self.person_conf:
                    continue
                x1 = int(max(0, min(w, round((float(row[0]) - pad_w) / scale))))
                y1 = int(max(0, min(h, round((float(row[1]) - pad_h) / scale))))
                x2 = int(max(0, min(w, round((float(row[2]) - pad_w) / scale))))
                y2 = int(max(0, min(h, round((float(row[3]) - pad_h) / scale))))
                if x2 > x1 + 4 and y2 > y1 + 4:
                    results.append(PersonDetection(bbox=(x1, y1, x2, y2), confidence=conf))
            return results

        # Case B: Raw anchor-free head (84, N) or (N, 84) => [cx, cy, bw, bh, cls0..cls79]
        preds = raw.T if (raw.ndim == 2 and raw.shape[0] < raw.shape[1] and raw.shape[0] >= 5) else raw
        if preds.ndim != 2 or preds.shape[1] < 5:
            return []

        person_scores = preds[:, 4]
        mask = person_scores >= self.person_conf
        filtered = preds[mask]
        if filtered.shape[0] == 0:
            return []

        boxes_xywh: list[list[int]] = []
        scores: list[float] = []
        for row in filtered:
            cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
            score = float(row[4])
            x1 = (cx - bw * 0.5 - pad_w) / scale
            y1 = (cy - bh * 0.5 - pad_h) / scale
            rw = bw / scale
            rh = bh / scale
            boxes_xywh.append([int(round(x1)), int(round(y1)), int(round(rw)), int(round(rh))])
            scores.append(score)

        indices = cv2.dnn.NMSBoxes(boxes_xywh, scores, self.person_conf, 0.45)
        if len(indices) == 0:
            return []
        for idx in np.asarray(indices).reshape(-1):
            bx, by, bw_i, bh_i = boxes_xywh[int(idx)]
            x1 = max(0, min(w, bx))
            y1 = max(0, min(h, by))
            x2 = max(0, min(w, bx + bw_i))
            y2 = max(0, min(h, by + bh_i))
            if x2 > x1 + 4 and y2 > y1 + 4:
                results.append(PersonDetection(bbox=(x1, y1, x2, y2), confidence=scores[int(idx)]))
        return results

    def detect_faces(self, frame: np.ndarray) -> list[FaceDetection]:
        if frame is None or frame.size == 0:
            return []
        if self._scrfd_session is not None:
            return self._detect_faces_scrfd(frame)
        if self._yunet is None:
            return []
        h, w = frame.shape[:2]
        if self._yunet_input_size != (w, h):
            self._yunet.setInputSize((w, h))
            self._yunet_input_size = (w, h)
        _, faces = self._yunet.detect(frame)
        if faces is None or len(faces) == 0:
            return []

        results: list[FaceDetection] = []
        for row in faces:
            x, y, fw, fh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
            x1 = max(0, min(w, int(round(x))))
            y1 = max(0, min(h, int(round(y))))
            x2 = max(0, min(w, int(round(x + fw))))
            y2 = max(0, min(h, int(round(y + fh))))
            if x2 <= x1 + 4 or y2 <= y1 + 4:
                continue
            landmarks = np.asarray(row[4:14], dtype=np.float32).reshape(5, 2)
            conf = float(row[14])
            results.append(
                FaceDetection(
                    bbox=(x1, y1, x2, y2),
                    confidence=conf,
                    landmarks=landmarks,
                    raw_row=np.asarray(row, dtype=np.float32),
                )
            )
        return results
