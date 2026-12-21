"""Face recognizer supporting InsightFace 512D ArcFace (w600k_r50.onnx) with SFace 128D fallback."""

from __future__ import annotations

import logging
import os
import uuid
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from engine.config import detect_onnx_providers, get_avatars_dir, get_models_dir
from engine.db import Database
from engine.vision.detector import FaceDetection

logger = logging.getLogger(__name__)

# Standard InsightFace 5-point alignment template for 112x112 ArcFace crops
ARCFACE_DST_LANDMARKS = np.array(
    [
        [38.2946, 51.6963],
        [73.5318, 51.5014],
        [56.0252, 71.7366],
        [41.5493, 92.3655],
        [70.7299, 92.2041],
    ],
    dtype=np.float32,
)


@dataclass
class MatchResult:
    identity_id: int | None
    name: str
    role_type: str  # owner | trusted | blacklist | stranger
    similarity: float


def _l2_normalize(vec: np.ndarray) -> np.ndarray:
    arr = np.asarray(vec, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(arr))
    if norm > 1e-8:
        arr = arr / norm
    return arr.astype(np.float32)


def _align_arcface(frame: np.ndarray, landmarks: np.ndarray) -> np.ndarray:
    src = np.asarray(landmarks, dtype=np.float32).reshape(5, 2)
    matrix, _ = cv2.estimateAffinePartial2D(src, ARCFACE_DST_LANDMARKS, method=cv2.LMEDS)
    if matrix is None:
        return cv2.resize(frame, (112, 112), interpolation=cv2.INTER_LINEAR)
    return cv2.warpAffine(frame, matrix, (112, 112), borderValue=(0, 0, 0))


class FaceRecognizer:
    """Prefers 512-dim InsightFace ArcFace (w600k_r50.onnx), falls back to 128-dim SFace."""

    def __init__(self, models_dir: Path | None = None, enable_gpu: bool = True) -> None:
        self.models_dir = Path(models_dir) if models_dir else get_models_dir()
        self.enable_gpu = enable_gpu
        self.providers = detect_onnx_providers(enable_gpu=enable_gpu, model_kind="arcface")
        self.active_providers: list[str] = ["CPUExecutionProvider"]
        self._arcface_session: ort.InferenceSession | None = None
        self._arcface_input_name: str = ""
        self._sface_model: cv2.FaceRecognizerSF | None = None
        self.model_name: str = "none"
        self.embedding_dim: int = 128
        self._load_model()

    def reload_providers(self, enable_gpu: bool) -> None:
        if enable_gpu == self.enable_gpu:
            return
        self.enable_gpu = enable_gpu
        self.providers = detect_onnx_providers(enable_gpu=enable_gpu, model_kind="arcface")
        self._arcface_session = None
        self._sface_model = None
        self._load_model()

    def _load_model(self) -> None:
        arcface_path = self.models_dir / "arcface_w600k_r50.onnx"
        if arcface_path.exists():
            try:
                arc_providers = detect_onnx_providers(enable_gpu=self.enable_gpu, model_kind="arcface")
                sess_opts = ort.SessionOptions()
                sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                sess_opts.log_severity_level = 3
                sess_opts.intra_op_num_threads = min(4, os.cpu_count() or 4)
                if any(p == "DmlExecutionProvider" or (isinstance(p, tuple) and p[0] == "DmlExecutionProvider") for p in arc_providers):
                    sess_opts.enable_mem_pattern = False
                    sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                try:
                    sess = ort.InferenceSession(
                        str(arcface_path), sess_options=sess_opts, providers=arc_providers
                    )
                    inp_name = sess.get_inputs()[0].name
                    if any(p != "CPUExecutionProvider" for p in sess.get_providers()):
                        dummy_arc = np.zeros((1, 3, 112, 112), dtype=np.float32)
                        sess.run(None, {inp_name: dummy_arc})
                except Exception as exc:
                    logger.warning("Preferred providers %s failed for ArcFace (%s); using CPU", arc_providers, exc)
                    cpu_opts = ort.SessionOptions()
                    cpu_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                    cpu_opts.log_severity_level = 3
                    cpu_opts.intra_op_num_threads = min(4, os.cpu_count() or 4)
                    sess = ort.InferenceSession(
                        str(arcface_path), sess_options=cpu_opts, providers=["CPUExecutionProvider"]
                    )
                self._arcface_session = sess
                self._arcface_input_name = sess.get_inputs()[0].name
                self.active_providers = list(sess.get_providers())
                out_shape = sess.get_outputs()[0].shape
                self.embedding_dim = int(out_shape[-1]) if out_shape and isinstance(out_shape[-1], int) else 512
                self.model_name = "arcface_w600k_r50"
                logger.info(
                    "Loaded ArcFace R50 ONNX (%dD) from %s with providers=%s",
                    self.embedding_dim,
                    arcface_path,
                    self.active_providers,
                )
                return
            except Exception as exc:
                logger.warning("Failed to load ArcFace R50 (%s); falling back to SFace", exc)

        sface_path = self.models_dir / "face_recognition_sface.onnx"
        if sface_path.exists():
            self._sface_model = cv2.FaceRecognizerSF.create(
                str(sface_path),
                "",
                backend_id=cv2.dnn.DNN_BACKEND_OPENCV,
                target_id=cv2.dnn.DNN_TARGET_CPU,
            )
            self.model_name = "sface"
            self.embedding_dim = 128
            logger.info("Loaded SFace fallback recognizer (128D) from %s", sface_path)
        else:
            logger.warning("No face recognition model found in %s", self.models_dir)

    @property
    def is_ready(self) -> bool:
        return self._arcface_session is not None or self._sface_model is not None

    def _run_arcface_crop(self, aligned_bgr: np.ndarray) -> np.ndarray:
        assert self._arcface_session is not None
        rgb = cv2.cvtColor(aligned_bgr, cv2.COLOR_BGR2RGB)
        norm = (rgb.astype(np.float32) - 127.5) / 127.5
        blob = np.transpose(norm, (2, 0, 1))[None, ...]
        outputs = self._arcface_session.run(None, {self._arcface_input_name: blob})
        return _l2_normalize(np.asarray(outputs[0], dtype=np.float32))

    def extract_embedding(
        self,
        frame: np.ndarray,
        face: FaceDetection,
        use_tta: bool = False,
    ) -> np.ndarray:
        """Align face with 5 landmarks and extract L2-normalized embedding (512D ArcFace or 128D SFace)."""
        if self._arcface_session is not None:
            aligned = _align_arcface(frame, face.landmarks)
            vec = self._run_arcface_crop(aligned)
            if use_tta:
                flipped = cv2.flip(aligned, 1)
                vec_flip = self._run_arcface_crop(flipped)
                vec = _l2_normalize(vec + vec_flip)
            return vec

        if self._sface_model is not None:
            aligned = self._sface_model.alignCrop(frame, face.raw_row)
            vec = _l2_normalize(np.asarray(self._sface_model.feature(aligned), dtype=np.float32))
            if use_tta:
                flipped = cv2.flip(aligned, 1)
                vec_flip = _l2_normalize(np.asarray(self._sface_model.feature(flipped), dtype=np.float32))
                vec = _l2_normalize(vec + vec_flip)
            return vec

        raise RuntimeError("No face recognition model is loaded")

    def match_embedding(
        self,
        query_vec: np.ndarray,
        db: Database,
        threshold: float = 0.363,
    ) -> MatchResult:
        """Multi-template vectorized dot product cosine matching (max score across templates)."""
        meta, matrix = db.get_enabled_embeddings(expected_dim=self.embedding_dim)
        if len(meta) == 0 or matrix.shape[0] == 0:
            return MatchResult(identity_id=None, name="陌生人", role_type="stranger", similarity=0.0)

        q = _l2_normalize(query_vec)
        if matrix.shape[1] != q.shape[0]:
            return MatchResult(identity_id=None, name="陌生人", role_type="stranger", similarity=0.0)

        sims = matrix @ q
        best_idx = int(np.argmax(sims))
        best_sim = float(sims[best_idx])
        if best_sim >= threshold:
            matched = meta[best_idx]
            return MatchResult(
                identity_id=int(matched["id"]),
                name=str(matched["name"]),
                role_type=str(matched["role_type"]),
                similarity=best_sim,
            )
        return MatchResult(identity_id=None, name="陌生人", role_type="stranger", similarity=best_sim)

    def save_avatar_thumbnail(self, frame: np.ndarray, face: FaceDetection) -> str:
        """Crop a clean square avatar thumbnail around the detected face preserving aspect ratio."""
        h, w = frame.shape[:2]
        x1, y1, x2, y2 = face.bbox
        cx = (x1 + x2) // 2
        cy = (y1 + y2) // 2
        side = int(max(x2 - x1, y2 - y1) * 1.85)
        half = max(36, side // 2)
        sx1 = cx - half
        sy1 = cy - half
        sx2 = cx + half
        sy2 = cy + half

        # Pad out-of-bounds edges neutrally instead of distorting/clipping the face
        pad_left = max(0, -sx1)
        pad_top = max(0, -sy1)
        pad_right = max(0, sx2 - w)
        pad_bottom = max(0, sy2 - h)
        crop = frame[max(0, sy1) : min(h, sy2), max(0, sx1) : min(w, sx2)]
        if pad_left or pad_top or pad_right or pad_bottom:
            crop = cv2.copyMakeBorder(
                crop,
                pad_top,
                pad_bottom,
                pad_left,
                pad_right,
                cv2.BORDER_REPLICATE,
            )
        avatar = cv2.resize(crop, (256, 256), interpolation=cv2.INTER_AREA)
        filename = f"{uuid.uuid4().hex[:12]}.jpg"
        dest = get_avatars_dir() / filename
        cv2.imwrite(str(dest), avatar, [cv2.IMWRITE_JPEG_QUALITY, 92])
        return str(dest)

    @staticmethod
    def average_embeddings(embeddings: list[np.ndarray]) -> np.ndarray:
        """Average multiple same-dimension face embeddings and re-normalize to unit L2 norm."""
        if not embeddings:
            raise ValueError("At least one face embedding is required")
        dim = int(np.asarray(embeddings[0]).reshape(-1).shape[0])
        stacked = np.vstack([np.asarray(e, dtype=np.float32).reshape(1, dim) for e in embeddings])
        mean_vec = np.mean(stacked, axis=0)
        return _l2_normalize(mean_vec)
