#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

GESTURE_KEYS = ["finger_in_mouth", "index_finger_up", "two_middle_fingers"]
WEIGHTS = {"rule": 0.55, "online": 0.30, "periodic": 0.15}

SKLEARN = True
try:
    import numpy as np
    from sklearn.linear_model import SGDClassifier
    from sklearn.neural_network import MLPClassifier
except Exception:
    SKLEARN = False
    np = None
    SGDClassifier = None
    MLPClassifier = None


def now_ms() -> int:
    return int(time.time() * 1000)


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, float(v)))


def send_json(pipe, payload: Dict[str, Any]):
    pipe.write((json.dumps(payload, separators=(",", ":")) + "\n").encode("utf-8"))
    pipe.flush()


def connect_pipe(pipe_path: str, timeout_s: float = 10.0):
    start = time.time()
    while True:
        try:
            return open(pipe_path, "r+b", buffering=0)
        except OSError:
            if time.time() - start >= timeout_s:
                raise
            time.sleep(0.08)


def decode_image(image_path: str):
    import cv2

    with open(image_path, "rb") as file_obj:
        raw = file_obj.read()
    if not raw:
        return None
    arr = np.frombuffer(raw, dtype=np.uint8)
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


def dist(a: Dict[str, float], b: Dict[str, float]) -> float:
    dx = a["x"] - b["x"]
    dy = a["y"] - b["y"]
    dz = a.get("z", 0.0) - b.get("z", 0.0)
    return float((dx * dx + dy * dy + dz * dz) ** 0.5)


class LearningDB:
    def __init__(self, db_path: Path):
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self):
        self.conn.executescript(
            """
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS sessions (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              started_at INTEGER NOT NULL,
              ended_at INTEGER,
              camera_id TEXT,
              app_version TEXT,
              tracker_mode TEXT
            );
            CREATE TABLE IF NOT EXISTS detections (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              session_id INTEGER,
              ts INTEGER NOT NULL,
              gesture_key TEXT,
              confidence REAL,
              active_state TEXT,
              decision_id TEXT UNIQUE,
              model_version TEXT,
              source TEXT
            );
            CREATE TABLE IF NOT EXISTS features (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              detection_id INTEGER,
              ts INTEGER NOT NULL,
              feature_json TEXT,
              quality_json TEXT,
              face_json TEXT,
              hand_count INTEGER
            );
            CREATE TABLE IF NOT EXISTS feedback (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              detection_id INTEGER,
              ts INTEGER NOT NULL,
              label_type TEXT,
              expected_gesture TEXT,
              reason TEXT,
              explicit INTEGER,
              user_note TEXT
            );
            CREATE TABLE IF NOT EXISTS model_snapshots (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              ts INTEGER NOT NULL,
              model_type TEXT,
              version TEXT,
              metrics_json TEXT,
              path TEXT,
              promoted INTEGER
            );
            CREATE TABLE IF NOT EXISTS errors (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              session_id INTEGER,
              ts INTEGER NOT NULL,
              code TEXT,
              source TEXT,
              recoverable INTEGER,
              meta_json TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_detections_ts ON detections(ts);
            CREATE INDEX IF NOT EXISTS idx_feedback_label_ts ON feedback(label_type, ts);
            CREATE INDEX IF NOT EXISTS idx_features_ts ON features(ts);
            CREATE INDEX IF NOT EXISTS idx_errors_code_ts ON errors(code, ts);
            """
        )
        self.conn.commit()

    def start_session(self, camera_id: Optional[str]) -> int:
        cur = self.conn.cursor()
        cur.execute(
            "INSERT INTO sessions(started_at, camera_id, app_version, tracker_mode) VALUES (?, ?, ?, ?)",
            (now_ms(), camera_id, "1.0.0", "native_sidecar"),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def end_session(self, session_id: Optional[int]):
        if session_id:
            self.conn.execute("UPDATE sessions SET ended_at = ? WHERE id = ?", (now_ms(), session_id))
            self.conn.commit()

    def insert_detection(self, session_id: Optional[int], ts: int, gesture: Optional[str], confidence: float, state: str, decision_id: str, version: str, source: str) -> int:
        cur = self.conn.cursor()
        cur.execute(
            """
            INSERT OR REPLACE INTO detections(session_id, ts, gesture_key, confidence, active_state, decision_id, model_version, source)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (session_id, ts, gesture, confidence, state, decision_id, version, source),
        )
        self.conn.commit()
        return int(cur.lastrowid)

    def insert_feature(self, detection_id: int, ts: int, feature: List[float], quality: Dict[str, Any], face: Optional[Dict[str, Any]], hand_count: int):
        self.conn.execute(
            "INSERT INTO features(detection_id, ts, feature_json, quality_json, face_json, hand_count) VALUES (?, ?, ?, ?, ?, ?)",
            (detection_id, ts, json.dumps(feature), json.dumps(quality or {}), json.dumps(face or {}), hand_count),
        )
        self.conn.commit()

    def insert_feedback(self, detection_id: Optional[int], label_type: str, expected: Optional[str], reason: Optional[str], explicit: bool):
        self.conn.execute(
            "INSERT INTO feedback(detection_id, ts, label_type, expected_gesture, reason, explicit) VALUES (?, ?, ?, ?, ?, ?)",
            (detection_id, now_ms(), label_type, expected, reason, int(bool(explicit))),
        )
        self.conn.commit()

    def detection_feature_by_decision(self, decision_id: str):
        row = self.conn.execute(
            """
            SELECT d.id as detection_id, d.gesture_key, f.feature_json
            FROM detections d
            LEFT JOIN features f ON f.detection_id = d.id
            WHERE d.decision_id = ?
            ORDER BY f.id DESC LIMIT 1
            """,
            (decision_id,),
        ).fetchone()
        if not row:
            return None
        try:
            feature = json.loads(row["feature_json"] or "[]")
        except Exception:
            feature = []
        return {"detection_id": int(row["detection_id"]), "gesture_key": row["gesture_key"], "feature": feature}

    def training_rows(self, limit: int = 2000):
        return self.conn.execute(
            """
            SELECT fb.label_type, fb.expected_gesture, d.gesture_key, f.feature_json
            FROM feedback fb
            JOIN detections d ON d.id = fb.detection_id
            JOIN features f ON f.detection_id = d.id
            ORDER BY fb.id DESC LIMIT ?
            """,
            (int(limit),),
        ).fetchall()

    def summary(self):
        names = ["sessions", "detections", "features", "feedback", "model_snapshots", "errors"]
        out = {}
        for name in names:
            row = self.conn.execute(f"SELECT COUNT(*) as c FROM {name}").fetchone()
            out[name] = int(row["c"] if row else 0)
        return out


class TrackerCore:
    def __init__(self, data_root: Path):
        self.data_root = data_root
        self.db = LearningDB(data_root / "monkers-learning.db")
        self.session_id: Optional[str] = None
        self.db_session_id: Optional[int] = None
        self.model_ready = False
        self.model_mode = "uninitialized"
        self.model_error = ""
        self.hands = None
        self.face = None
        self.last_hands: List[Dict[str, Any]] = []
        self.last_face: Optional[Dict[str, Any]] = None
        self.last_detected_at = 0
        self.feedback_count = 0
        self.learning_enabled = True
        self.online_updates = 0
        self.periodic_runs = 0
        self.periodic_version = 0
        self.last_train_status = {}
        self.recent_decisions: Dict[str, Dict[str, Any]] = {}

        self.binary_models = {}
        self.binary_init = {}
        self.periodic_model = None
        if SKLEARN:
            for key in GESTURE_KEYS:
                self.binary_models[key] = SGDClassifier(loss="log_loss", random_state=42)
                self.binary_init[key] = False

    def ensure_models(self):
        if self.model_ready:
            return
        try:
            import mediapipe as mp

            self.hands = mp.solutions.hands.Hands(
                static_image_mode=False,
                max_num_hands=2,
                model_complexity=1,
                min_detection_confidence=0.45,
                min_tracking_confidence=0.45,
            )
            self.face = mp.solutions.face_detection.FaceDetection(model_selection=0, min_detection_confidence=0.45)
            self.model_ready = True
            self.model_mode = "mediapipe_cpu"
            self.model_error = ""
        except Exception as exc:
            self.model_ready = False
            self.model_mode = "disabled"
            self.model_error = str(exc)

    def model_status(self):
        return {
            "ready": bool(self.model_ready),
            "mode": self.model_mode,
            "modelMode": self.model_mode,
            "code": "MODEL_INIT_FAILED" if not self.model_ready else "",
            "message": self.model_error,
            "modelVersion": self.model_version(),
            "ts": now_ms(),
        }

    def model_version(self):
        return f"online-{self.online_updates}-periodic-{self.periodic_version}"

    def set_session(self, sid: str, config: Dict[str, Any]):
        self.session_id = sid
        self.db_session_id = self.db.start_session(config.get("cameraId"))
        self.ensure_models()
        return self.model_status()

    def stop_session(self):
        self.db.end_session(self.db_session_id)
        self.db_session_id = None
        self.session_id = None

    def learning_status(self):
        return {
            "enabled": bool(SKLEARN and self.learning_enabled),
            "available": bool(SKLEARN),
            "onlineUpdates": self.online_updates,
            "periodicTrainRuns": self.periodic_runs,
            "feedbackCount": self.feedback_count,
            "modelVersion": self.model_version(),
            "lastTrainStatus": self.last_train_status,
            "dbSummary": self.db.summary(),
            "ts": now_ms(),
        }

    def set_learning_enabled(self, enabled: bool):
        self.learning_enabled = bool(enabled)
        return self.learning_status()

    def _extract_hands(self, result):
        if not result or not result.multi_hand_landmarks:
            return []
        out = []
        for hand in result.multi_hand_landmarks:
            points = [{"x": float(p.x), "y": float(p.y), "z": float(p.z)} for p in hand.landmark[:21]]
            if len(points) == 21:
                out.append({"landmarks": points})
        return out

    def _extract_face(self, result):
        if not result or not result.detections:
            return None
        d = result.detections[0]
        b = d.location_data.relative_bounding_box
        x = float(b.xmin)
        y = float(b.ymin)
        w = float(b.width)
        h = float(b.height)
        return {
            "score": float(d.score[0] if d.score else 0.0),
            "bboxNorm": {"x": x, "y": y, "width": w, "height": h},
            "centerNorm": {"x": x + w * 0.5, "y": y + h * 0.42},
            "mouthNorm": {"x": x + w * 0.5, "y": y + h * 0.7},
            "sizeNorm": max(w, h),
        }

    def _rule_scores(self, hands: List[Dict[str, Any]], face: Optional[Dict[str, Any]]):
        out = {k: 0.0 for k in GESTURE_KEYS}
        if not hands:
            return out
        per_hand_scores = []
        for hand_item in hands[:2]:
            hand = hand_item["landmarks"]
            palm = max(1e-5, dist(hand[0], hand[9]))
            idx_ext = clamp((dist(hand[8], hand[0]) / palm - 0.9) / 1.0)
            mid_ext = clamp((dist(hand[12], hand[0]) / palm - 0.9) / 1.0)
            ring_ext = clamp((dist(hand[16], hand[0]) / palm - 0.9) / 1.0)
            pinky_ext = clamp((dist(hand[20], hand[0]) / palm - 0.9) / 1.0)

            others_curled = clamp(((1.0 - mid_ext) + (1.0 - ring_ext) + (1.0 - pinky_ext)) / 3.0)
            others_extended = clamp((mid_ext + ring_ext + pinky_ext) / 3.0)
            thumb_idx_centered = clamp(1.0 - abs(dist(hand[4], hand[8]) / palm - 0.42) / 0.42)

            near_mouth = 0.0
            if face and face.get("mouthNorm"):
                m = face["mouthNorm"]
                size = max(0.1, float(face.get("sizeNorm") or 0.3))
                d = ((hand[8]["x"] - m["x"]) ** 2 + (hand[8]["y"] - m["y"]) ** 2) ** 0.5 / size
                near_mouth = clamp(1.0 - d / 1.16)

            far_mouth = clamp((0.26 - near_mouth) / 0.26) if face else 0.06

            index_score = clamp(
                idx_ext * 0.68 +
                others_curled * 0.34 -
                others_extended * 0.34 +
                far_mouth * 0.18 -
                near_mouth * 0.4 +
                0.02
            )

            middle_dominance = clamp(mid_ext - max(idx_ext, ring_ext, pinky_ext))
            middle_score = clamp(
                mid_ext * 0.62 +
                middle_dominance * 0.28 +
                others_curled * 0.24 -
                others_extended * 0.35 +
                0.03
            )

            mouth_score = clamp(
                near_mouth * 0.72 +
                idx_ext * 0.18 +
                thumb_idx_centered * 0.1
            )
            if not face:
                mouth_score *= 0.25

            per_hand_scores.append({
                "index": index_score,
                "middle": middle_score,
                "mouth": mouth_score,
            })

        out["index_finger_up"] = max(item["index"] for item in per_hand_scores)
        mouth_best = max(item["mouth"] for item in per_hand_scores)
        out["finger_in_mouth"] = clamp(mouth_best)

        middle_values = sorted((item["middle"] for item in per_hand_scores), reverse=True)
        if len(middle_values) >= 2:
            out["two_middle_fingers"] = clamp((middle_values[0] + middle_values[1]) / 2.0 + 0.08)
        else:
            out["two_middle_fingers"] = clamp(middle_values[0] * 0.74 if middle_values else 0.0)
        return out

    def _feature_vector(self, hands: List[Dict[str, Any]], face: Optional[Dict[str, Any]], rule: Dict[str, float]):
        vector: List[float] = []
        hand = hands[0]["landmarks"] if hands else []
        if hand:
            palm = max(1e-5, dist(hand[0], hand[9]))
            wrist = hand[0]
            for p in hand:
                vector.extend([(p["x"] - wrist["x"]) / palm, (p["y"] - wrist["y"]) / palm, (p.get("z", 0.0) - wrist.get("z", 0.0)) / palm])
            if face and face.get("mouthNorm"):
                m = face["mouthNorm"]
                size = max(0.1, float(face.get("sizeNorm") or 0.3))
                vector.append((((hand[8]["x"] - m["x"]) ** 2 + (hand[8]["y"] - m["y"]) ** 2) ** 0.5) / size)
            else:
                vector.append(1.5)
        else:
            vector.extend([0.0] * (21 * 3 + 1))
        vector.extend([float(rule[k]) for k in GESTURE_KEYS])
        return vector

    def _predict_online(self, vector: List[float]):
        scores = {k: 0.0 for k in GESTURE_KEYS}
        if not SKLEARN or not vector:
            return scores
        x = np.asarray([vector], dtype=np.float32)
        for key in GESTURE_KEYS:
            if not self.binary_init.get(key):
                continue
            try:
                scores[key] = clamp(float(self.binary_models[key].predict_proba(x)[0][1]))
            except Exception:
                scores[key] = 0.0
        return scores

    def _predict_periodic(self, vector: List[float]):
        scores = {k: 0.0 for k in GESTURE_KEYS}
        if not SKLEARN or self.periodic_model is None or not vector:
            return scores
        x = np.asarray([vector], dtype=np.float32)
        try:
            probs = self.periodic_model.predict_proba(x)[0]
            for i, key in enumerate(GESTURE_KEYS):
                scores[key] = clamp(float(probs[i]) if i < len(probs) else 0.0)
        except Exception:
            pass
        return scores

    def _blend(self, rule, online, periodic):
        return {k: clamp(rule[k] * WEIGHTS["rule"] + online[k] * WEIGHTS["online"] + periodic[k] * WEIGHTS["periodic"]) for k in GESTURE_KEYS}

    def process_frame(self, image_path: str, frame_id: int, frame_ts: int):
        import cv2

        started = now_ms()
        frame = decode_image(image_path)
        if frame is None:
            raise RuntimeError(f"Unable to decode frame file: {image_path}")

        hands = []
        face = self.last_face
        source = "none"
        state = "lost"
        if self.model_ready and self.hands and self.face:
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            hands_res = self.hands.process(rgb)
            face_res = self.face.process(rgb)
            hands = self._extract_hands(hands_res)
            new_face = self._extract_face(face_res)
            if new_face:
                face = new_face
                self.last_face = new_face
            if hands:
                self.last_hands = hands
                self.last_detected_at = now_ms()
                source = "primary_gpu"
                state = "healthy"
            elif self.last_hands and now_ms() - self.last_detected_at <= 320:
                hands = self.last_hands
                source = "predictive"
                state = "predicting"
        elif self.last_hands:
            hands = self.last_hands
            source = "predictive"
            state = "predicting"

        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        quality = {
            "frameStaleMs": max(0, now_ms() - int(frame_ts)),
            "blurScore": round(float(cv2.Laplacian(gray, cv2.CV_64F).var()), 2),
            "brightnessScore": round(float(np.mean(gray)), 2),
            "handPresenceAgeMs": max(0, now_ms() - self.last_detected_at) if hands else 9999,
            "facePresenceAgeMs": 0 if face else 9999,
        }

        rule = self._rule_scores(hands, face)
        feature = self._feature_vector(hands, face, rule)
        online = self._predict_online(feature)
        periodic = self._predict_periodic(feature)
        fused = self._blend(rule, online, periodic)

        gesture = None
        conf = 0.0
        for k in GESTURE_KEYS:
            if fused[k] > conf:
                conf = fused[k]
                gesture = k
        if conf < 0.34:
            gesture = None

        decision_id = str(uuid.uuid4())
        feature_hash = hashlib.sha1(np.asarray(feature, dtype=np.float32).tobytes()).hexdigest()
        detection_id = self.db.insert_detection(self.db_session_id, int(frame_ts), gesture, conf, state, decision_id, self.model_version(), source)
        self.db.insert_feature(detection_id, int(frame_ts), feature, quality, face, len(hands))
        self.recent_decisions[decision_id] = {"detection_id": detection_id, "gesture_key": gesture, "feature": feature}
        if len(self.recent_decisions) > 600:
            for key in list(self.recent_decisions.keys())[:200]:
                self.recent_decisions.pop(key, None)

        return {
            "ts": int(frame_ts),
            "frameId": int(frame_id),
            "source": source,
            "handCount": len(hands),
            "hands": hands,
            "face": face,
            "confidence": round(float(conf), 4),
            "quality": quality,
            "latencyMs": int(max(0, now_ms() - started)),
            "droppedFrames": 0,
            "recoveryState": state,
            "modelReady": bool(self.model_ready),
            "inferenceModelVersion": self.model_version(),
            "featureVectorHash": feature_hash,
            "decisionId": decision_id,
            "ruleScores": rule,
            "onlineScores": online,
            "periodicScores": periodic,
            "fusedScores": fused,
        }

    def _fit_binary(self, key: str, vector: List[float], label: int):
        if not SKLEARN or not self.learning_enabled or not vector:
            return
        x = np.asarray([vector], dtype=np.float32)
        y = np.asarray([int(label)], dtype=np.int32)
        model = self.binary_models[key]
        if not self.binary_init[key]:
            model.partial_fit(x, y, classes=np.asarray([0, 1], dtype=np.int32))
            self.binary_init[key] = True
        else:
            model.partial_fit(x, y)
        self.online_updates += 1

    def _train_periodic(self):
        if not SKLEARN or not self.learning_enabled:
            return None
        rows = self.db.training_rows(2400)
        x_rows, y_rows = [], []
        for row in rows:
            expected = row["expected_gesture"] if row["expected_gesture"] in GESTURE_KEYS else None
            predicted = row["gesture_key"] if row["gesture_key"] in GESTURE_KEYS else None
            label_type = str(row["label_type"] or "")
            target = expected or predicted if label_type == "correct" else expected if label_type in ("missed", "false_positive") else None
            if not target:
                continue
            try:
                feature = json.loads(row["feature_json"] or "[]")
            except Exception:
                feature = []
            if not feature:
                continue
            x_rows.append([float(v) for v in feature])
            y_rows.append(GESTURE_KEYS.index(target))
        if len(x_rows) < 24:
            return None
        x = np.asarray(x_rows, dtype=np.float32)
        y = np.asarray(y_rows, dtype=np.int32)
        split = max(8, int(len(x) * 0.2))
        if len(x) - split < 14:
            return None
        model = MLPClassifier(hidden_layer_sizes=(48, 24), max_iter=220, random_state=42)
        model.fit(x[:-split], y[:-split])
        acc = float(model.score(x[-split:], y[-split:]))
        promote = self.periodic_model is None or acc >= float(self.last_train_status.get("accuracy", 0.0)) + 0.01
        if promote:
            self.periodic_model = model
            self.periodic_version += 1
        self.periodic_runs += 1
        status = {"promoted": promote, "accuracy": acc, "version": self.periodic_version, "trainRuns": self.periodic_runs, "rows": len(x_rows)}
        self.last_train_status = status
        return status

    def submit_feedback(self, payload: Dict[str, Any]):
        if not self.learning_enabled:
            return self.learning_status(), None
        decision_id = payload.get("decisionId")
        label_type = str(payload.get("labelType") or "")
        predicted = payload.get("predictedGesture")
        expected = payload.get("expectedGesture")
        reason = payload.get("reason")
        explicit = bool(payload.get("explicit", True))
        row = None
        if decision_id and decision_id in self.recent_decisions:
            row = self.recent_decisions[decision_id]
        elif decision_id:
            row = self.db.detection_feature_by_decision(decision_id)
        detection_id = row["detection_id"] if row else None
        vector = row.get("feature", []) if row else []
        predicted_key = row.get("gesture_key") if row else predicted
        expected_key = expected if expected in GESTURE_KEYS else None
        self.db.insert_feedback(detection_id, label_type, expected_key, reason, explicit)
        self.feedback_count += 1

        if vector:
            if label_type == "correct":
                target = expected_key or predicted_key
                if target in GESTURE_KEYS:
                    for key in GESTURE_KEYS:
                        self._fit_binary(key, vector, 1 if key == target else 0)
            elif label_type == "false_positive":
                if predicted_key in GESTURE_KEYS:
                    self._fit_binary(predicted_key, vector, 0)
                if expected_key in GESTURE_KEYS:
                    self._fit_binary(expected_key, vector, 1)
            elif label_type == "missed" and expected_key in GESTURE_KEYS:
                self._fit_binary(expected_key, vector, 1)

        train_status = self._train_periodic() if self.feedback_count % 12 == 0 else None
        return self.learning_status(), train_status

    def export_snapshot(self):
        out_path = self.data_root / f"learning-snapshot-{now_ms()}.json"
        payload = {"exportedAt": now_ms(), "learningStatus": self.learning_status(), "modelStatus": self.model_status()}
        out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return {"ok": True, "path": str(out_path), "size": out_path.stat().st_size, "modelVersion": self.model_version()}


def run(pipe_path: str, model_root: str, data_root: str) -> int:
    _ = model_root
    tracker = TrackerCore(Path(data_root))
    try:
        pipe = connect_pipe(pipe_path)
    except Exception as exc:
        print(f"[sidecar] failed to connect pipe: {exc}", file=sys.stderr)
        return 2

    session_id = None
    send_json(pipe, {"type": "STATE", "sessionId": None, "payload": {"state": "cold_start", "ts": now_ms(), "modelMode": tracker.model_mode}})

    while True:
        line = pipe.readline()
        if not line:
            time.sleep(0.01)
            continue
        try:
            msg = json.loads(line.decode("utf-8").strip())
        except Exception:
            send_json(pipe, {"type": "ERROR", "sessionId": session_id, "payload": {"code": "INVALID_JSON", "message": "Could not parse request JSON.", "recoverable": True, "ts": now_ms()}})
            continue

        req_type = str(msg.get("type", ""))
        req_session = msg.get("sessionId")
        payload = msg.get("payload") or {}
        try:
            if req_type == "INIT":
                session_id = str(req_session or "")
                model_status = tracker.set_session(session_id, payload.get("config") or {})
                send_json(pipe, {"type": "READY", "sessionId": session_id, "payload": {"state": "recovering", "ts": now_ms()}})
                send_json(pipe, {"type": "MODEL_STATUS", "sessionId": session_id, "payload": model_status})
                send_json(pipe, {"type": "LEARNING_STATUS", "sessionId": session_id, "payload": tracker.learning_status()})
                send_json(pipe, {"type": "STATE", "sessionId": session_id, "payload": {"state": "healthy" if model_status.get("ready") else "degraded", "ts": now_ms(), "modelMode": model_status.get("mode", "unknown")}})
            elif req_type == "FRAME":
                frame_id = int(payload.get("frameId") or 0)
                frame_ts = int(payload.get("timestamp") or now_ms())
                key = str(payload.get("sharedMemoryKey") or "")
                result = tracker.process_frame(key, frame_id, frame_ts)
                send_json(pipe, {"type": "RESULT", "sessionId": session_id, "payload": result})
                if frame_id % 24 == 0:
                    send_json(pipe, {"type": "HEALTH", "sessionId": session_id, "payload": {"state": result.get("recoveryState", "unknown"), "source": result.get("source", "none"), "frameCount": frame_id, "latencyMs": result.get("latencyMs", 0), "ts": now_ms()}})
            elif req_type == "FEEDBACK":
                status, train_status = tracker.submit_feedback(payload)
                send_json(pipe, {"type": "LEARNING_STATUS", "sessionId": session_id, "payload": status})
                if train_status:
                    send_json(pipe, {"type": "TRAIN_STATUS", "sessionId": session_id, "payload": train_status})
            elif req_type == "GET_LEARNING_STATUS":
                send_json(pipe, {"type": "LEARNING_STATUS", "sessionId": session_id, "payload": tracker.learning_status()})
            elif req_type == "SET_LEARNING_ENABLED":
                enabled = bool(payload.get("enabled", True))
                send_json(pipe, {"type": "LEARNING_STATUS", "sessionId": session_id, "payload": tracker.set_learning_enabled(enabled)})
            elif req_type == "EXPORT_LEARNING_SNAPSHOT":
                send_json(pipe, {"type": "TRAIN_STATUS", "sessionId": session_id, "payload": tracker.export_snapshot()})
            elif req_type == "PING":
                send_json(pipe, {"type": "PONG", "sessionId": session_id, "payload": {"ts": now_ms()}})
            elif req_type == "STOP":
                tracker.stop_session()
                send_json(pipe, {"type": "STATE", "sessionId": session_id, "payload": {"state": "stopped", "ts": now_ms()}})
                break
            else:
                send_json(pipe, {"type": "ERROR", "sessionId": session_id, "payload": {"code": "UNKNOWN_TYPE", "message": f"Unknown request type: {req_type}", "recoverable": True, "ts": now_ms()}})
        except Exception as exc:
            send_json(pipe, {"type": "ERROR", "sessionId": session_id, "payload": {"code": "FRAME_PROCESS_ERROR", "message": str(exc), "recoverable": True, "ts": now_ms()}})

    try:
        pipe.close()
    except Exception:
        pass
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Monkers tracker sidecar")
    parser.add_argument("--pipe", required=True, help="Named pipe path")
    parser.add_argument("--model-root", required=False, default="", help="Model directory root")
    parser.add_argument("--data-root", required=False, default="data", help="Data directory root")
    args = parser.parse_args()
    return run(args.pipe, args.model_root, args.data_root)


if __name__ == "__main__":
    raise SystemExit(main())
