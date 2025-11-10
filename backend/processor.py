# -*- coding: utf-8 -*-
import numpy as np
import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
from typing import List, Dict
import pretty_midi

# --- 自作の note_to_name 関数 ---
def _note_to_name(note_number: int) -> str:
    """MIDIノート番号を音名に変換する (例: 60 -> 'C4')"""
    if not 0 <= note_number <= 127:
        raise ValueError("Note number must be between 0 and 127.")
    note_names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    note = note_names[note_number % 12]
    octave = (note_number // 12) - 1
    return f"{note}{octave}"

# --- 定数定義 ---
PITCH_RANGE = (21, 108)
OFFSET_SEARCH_RANGE_SEC = 2.0
OFFSET_SEARCH_STEP_SEC = 0.05
NOTE_MATCHING_THRESHOLD_SEC = 0.4

def extract_notes_from_midi(midi_path: str) -> list:
    """pretty_midiを使用してMIDIファイルからノート情報を抽出する。"""
    try:
        midi_data = pretty_midi.PrettyMIDI(midi_path)
        notes = []
        for instrument in midi_data.instruments:
            # ドラムトラックは無視する
            if instrument.is_drum:
                continue
            for note in instrument.notes:
                notes.append([
                    note.start,              # Start time in seconds
                    note.end - note.start,   # Duration in seconds
                    note.pitch,              # MIDI pitch
                    note.velocity            # Velocity
                ])
        return sorted(notes, key=lambda x: x[0])
    except Exception as e:
        print(f"Error processing MIDI file with pretty_midi: {e}")
        return []


def convert_user_notes(user_notes_json: List[Dict]) -> list:
    """
    フロントエンドから送られてきたユーザーノートの形式を内部形式に変換する。
    """
    return sorted(
        [
            [
                note['startTime'] / 1000.0,
                note['duration'] / 1000.0,
                note['pitch'],
                note['velocity']
            ]
            for note in user_notes_json
        ],
        key=lambda x: x[0]
    )

def find_best_offset(notes_ref: list, notes_user: list) -> float:
    """2つのノートリスト間の最適な時間的オフセットを見つける。"""
    if not notes_ref or not notes_user:
        return 0.0
    min_error = float('inf')
    best_offset = 0.0
    search_steps = int(OFFSET_SEARCH_RANGE_SEC * 2 / OFFSET_SEARCH_STEP_SEC)
    for i in range(search_steps + 1):
        offset = -OFFSET_SEARCH_RANGE_SEC + i * OFFSET_SEARCH_STEP_SEC
        total_error = 0
        num_comparison_notes = min(len(notes_ref), len(notes_user), 10)
        for i in range(num_comparison_notes):
            error = (notes_ref[i][0]) - (notes_user[i][0] + offset)
            total_error += error ** 2
        if total_error < min_error:
            min_error = total_error
            best_offset = offset
    return best_offset

def compare_midi(notes_ref: list, notes_user: list, offset: float) -> tuple:
    """
    2つのMIDIノートリストを比較し、マッチ情報、タイミング誤差、調整済みユーザーノートを返す。
    """
    adjusted_notes_user = [[n[0] + offset, n[1], n[2], n[3]] for n in notes_user]
    user_notes_by_pitch = {}
    for note in adjusted_notes_user:
        pitch = note[2]
        if pitch not in user_notes_by_pitch:
            user_notes_by_pitch[pitch] = []
        user_notes_by_pitch[pitch].append(note)
    
    matches = []
    timing_errors = []
    
    user_notes_pool = {pitch: notes.copy() for pitch, notes in user_notes_by_pitch.items()}

    for ref_note in notes_ref:
        ref_start, _, ref_pitch, _ = ref_note
        best_match = None
        min_diff = float('inf')
        
        if ref_pitch in user_notes_pool:
            for user_note in user_notes_pool[ref_pitch]:
                user_start = user_note[0]
                diff = abs(ref_start - user_start)
                if diff < min_diff:
                    min_diff = diff
                    best_match = user_note
        
        if best_match and min_diff < NOTE_MATCHING_THRESHOLD_SEC:
            timing_error = best_match[0] - ref_start
            matches.append([ref_note, best_match, timing_error])
            timing_errors.append(timing_error)
            user_notes_pool[ref_pitch].remove(best_match)
            
    return matches, timing_errors, adjusted_notes_user

def create_piano_roll_heatmap(notes_ref: list, adjusted_notes_user: list, matches: list) -> plt.Figure:
    """
    見本(灰色)、ユーザー演奏の評価(ヒートマップ)、余分なノート(青色)を重ねて描画する。
    """
    fig, ax = plt.subplots(figsize=(20, 10))

    # 1. 見本ノートを灰色で描画
    for note in notes_ref:
        start, duration, pitch, _ = note
        rect = plt.Rectangle(
            (start, pitch - 0.4), duration, 0.8,
            edgecolor='gray', facecolor='lightgray', alpha=0.7, linewidth=0.5
        )
        ax.add_patch(rect)

    # 2. マッチしたユーザーノートとその誤差の辞書を作成
    matched_user_note_to_error = {tuple(m[1]): m[2] for m in matches}

    # 3. ユーザーの演奏を描画 (マッチしたノートと余分なノート)
    norm = mcolors.Normalize(vmin=0, vmax=0.5)
    cmap = plt.get_cmap('Reds')
    
    for user_note in adjusted_notes_user:
        start, duration, pitch, _ = user_note
        user_note_tuple = tuple(user_note)
        
        if user_note_tuple in matched_user_note_to_error:
            error = matched_user_note_to_error[user_note_tuple]
            face_color = cmap(norm(abs(error)))
            edge_color = 'black'
        else:
            face_color = 'skyblue'
            edge_color = 'darkblue'

        rect = plt.Rectangle(
            (start, pitch - 0.4), duration, 0.8,
            edgecolor=edge_color, facecolor=face_color, linewidth=1, alpha=0.8
        )
        ax.add_patch(rect)

    if matches:
        sm = plt.cm.ScalarMappable(cmap=cmap, norm=norm)
        sm.set_array([])
        plt.colorbar(sm, ax=ax, label='Timing Error Magnitude (s)')

    ax.set_xlabel("Time (s)")
    ax.set_ylabel("Pitch (MIDI Note Number)")
    ax.set_title("Performance Comparison")
    ax.set_ylim(PITCH_RANGE)
    
    max_time = 0
    all_notes = notes_ref + adjusted_notes_user
    if all_notes:
        max_time = max(n[0] + n[1] for n in all_notes) if all_notes else 10
    ax.set_xlim(0, max_time * 1.05)

    ax.grid(True, which='major', axis='y', linestyle='--', linewidth=0.5)
    y_ticks = np.arange(PITCH_RANGE[0], PITCH_RANGE[1] + 1)
    y_labels = [f"{p} ({_note_to_name(p)})" if p % 12 in [0, 2, 4, 5, 7, 9, 11] else "" for p in y_ticks]
    ax.set_yticks(y_ticks)
    ax.set_yticklabels(y_labels, fontsize=8)
    fig.tight_layout()
    
    return fig
