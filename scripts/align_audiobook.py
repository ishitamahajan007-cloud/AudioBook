#!/usr/bin/env python3
"""
Chunked Forced-Alignment Pipeline for 20-Hour Audiobooks (Hindi / English).

Splits a large (~1 GB / 20h) audiobook into manageable overlapping chunks via ffmpeg,
runs WhisperX transcription + phoneme-level forced alignment (supporting Hindi `hi`
and English `en` wav2vec2 aligners), reconciles chunk overlaps, and outputs compact
JSON + WebVTT files compatible with Auralia's progressive transcript loader.

Usage:
  pip install whisperx torch torchaudio pypdf
  python scripts/align_audiobook.py \
    --audio audiobook.mp3 \
    --pdf companion.pdf \
    --language hi \
    --chunk-seconds 900 \
    --overlap-seconds 15 \
    --out-dir ./alignment_output
"""

import argparse
import json
import math
import os
import subprocess
import tempfile
from pathlib import Path


def get_audio_duration(audio_path: str) -> float:
    cmd = [
        "ffprobe",
        "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        audio_path,
    ]
    out = subprocess.check_output(cmd, text=True).strip()
    return float(out)


def format_vtt_time(seconds: float) -> str:
    ms = int(round((seconds % 1) * 1000))
    total = int(math.floor(seconds))
    hrs = total // 3600
    mins = (total % 3600) // 60
    secs = total % 60
    return f"{hrs:02d}:{mins:02d}:{secs:02d}.{ms:03d}"


def extract_chunk(audio_path: str, start_sec: float, duration_sec: float, out_wav: str) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-ss", str(start_sec),
        "-t", str(duration_sec),
        "-i", audio_path,
        "-ac", "1",
        "-ar", "16000",
        out_wav,
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main() -> None:
    parser = argparse.ArgumentParser(description="Chunked WhisperX audiobook forced aligner")
    parser.add_argument("--audio", required=True, help="Path to local ~1 GB audiobook file")
    parser.add_argument("--pdf", required=False, help="Optional companion PDF for reference verification")
    parser.add_argument("--language", default="hi", help="Language code (e.g. hi, en)")
    parser.add_argument("--model", default="large-v3", help="Whisper model size")
    parser.add_argument("--chunk-seconds", type=int, default=900, help="Chunk size (default: 15 min)")
    parser.add_argument("--overlap-seconds", type=int, default=15, help="Chunk overlap (default: 15 sec)")
    parser.add_argument("--device", default="cuda", help="cuda or cpu")
    parser.add_argument("--out-dir", default="./alignment_output", help="Output directory")
    args = parser.parse_args()

    import whisperx

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    total_duration = get_audio_duration(args.audio)
    print(f"Total audio duration: {total_duration / 3600:.2f} hours ({total_duration:.1f}s)")

    compute_type = "float16" if args.device == "cuda" else "int8"
    asr_model = whisperx.load_model(args.model, args.device, compute_type=compute_type, language=args.language)
    align_model, align_metadata = whisperx.load_align_model(language_code=args.language, device=args.device)

    global_segments = []
    step = args.chunk_seconds - args.overlap_seconds
    chunk_start = 0.0
    chunk_idx = 0

    with tempfile.TemporaryDirectory() as tmpdir:
        while chunk_start < total_duration:
            chunk_wav = os.path.join(tmpdir, f"chunk_{chunk_idx:04d}.wav")
            extract_chunk(args.audio, chunk_start, args.chunk_seconds, chunk_wav)

            audio_arr = whisperx.load_audio(chunk_wav)
            asr_result = asr_model.transcribe(audio_arr, batch_size=16, language=args.language)
            aligned = whisperx.align(
                asr_result["segments"],
                align_model,
                align_metadata,
                audio_arr,
                args.device,
                return_char_alignments=False,
            )

            # Keep segments whose midpoint falls outside the leading overlap discard zone
            keep_after = chunk_start + (args.overlap_seconds / 2.0 if chunk_idx > 0 else 0.0)
            keep_before = chunk_start + args.chunk_seconds - (
                args.overlap_seconds / 2.0 if (chunk_start + args.chunk_seconds) < total_duration else 0.0
            )

            for seg in aligned.get("segments", []):
                g_start = round(chunk_start + float(seg["start"]), 3)
                g_end = round(chunk_start + float(seg["end"]), 3)
                midpoint = (g_start + g_end) / 2.0

                if midpoint < keep_after or midpoint > keep_before:
                    continue

                words = []
                for w in seg.get("words", []):
                    if "start" in w and "end" in w:
                        words.append({
                            "text": w["word"].strip(),
                            "start": round(chunk_start + float(w["start"]), 3),
                            "end": round(chunk_start + float(w["end"]), 3),
                        })

                global_segments.append({
                    "id": f"s-{len(global_segments)}",
                    "chapterIndex": 0,
                    "start": g_start,
                    "end": g_end,
                    "text": seg["text"].strip(),
                    "words": words,
                })

            print(f"Processed chunk {chunk_idx} ({chunk_start:.0f}s - {min(total_duration, chunk_start + args.chunk_seconds):.0f}s)")
            chunk_start += step
            chunk_idx += 1

    # Write compact JSON
    json_path = out_dir / "alignment.json"
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump({"language": args.language, "segments": global_segments}, f, ensure_ascii=False, separators=(",", ":"))

    # Write companion WebVTT
    vtt_path = out_dir / "alignment.vtt"
    with open(vtt_path, "w", encoding="utf-8") as f:
        f.write("WEBVTT\n\n")
        for seg in global_segments:
            f.write(f"{format_vtt_time(seg['start'])} --> {format_vtt_time(seg['end'])}\n")
            f.write(f"{seg['text']}\n\n")

    print(f"Done! Wrote {len(global_segments)} segments to {json_path} and {vtt_path}")


if __name__ == "__main__":
    main()
