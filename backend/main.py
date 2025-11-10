import os
import io
import base64
from flask import Flask, request, jsonify, send_from_directory
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

from processor import (
    extract_notes_from_midi,
    convert_user_notes,
    find_best_offset,
    compare_midi,
    create_piano_roll_heatmap,
    NOTE_MATCHING_THRESHOLD_SEC
)

app = Flask(__name__)

# --- パス設定 ---
FRONTEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'frontend'))
SAMPLES_DIR = os.path.join(os.path.dirname(__file__), 'samples')


# --- フロントエンド配信ルート ---
@app.route('/')
def serve_index():
    return send_from_directory(FRONTEND_DIR, 'index.html')

@app.route('/<path:filename>')
def serve_static_files(filename):
    return send_from_directory(FRONTEND_DIR, filename)


# --- APIルート ---
@app.route('/samples', methods=['GET'])
def get_samples():
    try:
        sample_files = [f for f in os.listdir(SAMPLES_DIR) if f.endswith(('.mid', '.midi'))]
        samples_data = []
        for filename in sample_files:
            try:
                file_path = os.path.join(SAMPLES_DIR, filename)
                notes = extract_notes_from_midi(file_path)
                samples_data.append({"filename": filename, "notes": notes})
            except Exception as e:
                print(f"Could not process file {filename}: {e}")
        return jsonify(samples_data)
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/compare', methods=['POST'])
def compare_performance():
    try:
        data = request.get_json()
        sample_filename = data.get('sample_filename')
        user_notes_json = data.get('user_notes')

        if not sample_filename: return jsonify({"error": "Sample filename missing"}), 400
        
        user_notes_json = user_notes_json or []

        sample_path = os.path.join(SAMPLES_DIR, sample_filename)
        if not os.path.exists(sample_path): return jsonify({"error": "Sample file not found"}), 404
        
        notes_ref = extract_notes_from_midi(sample_path)
        notes_user = convert_user_notes(user_notes_json)

        total_ref_notes = len(notes_ref)
        
        if notes_user:
            offset = find_best_offset(notes_ref, notes_user)
            matches, timing_errors, adjusted_notes_user = compare_midi(notes_ref, notes_user, offset)
        else:
            matches, timing_errors, adjusted_notes_user = [], [], []

        # --- 総合点の計算 (さらに厳格化) ---
        score = 0
        if total_ref_notes > 0:
            # 1. ピッチ正確性スコア (70点満点) - ミスに対してより厳しく
            pitch_accuracy = len(matches) / total_ref_notes
            pitch_score = (pitch_accuracy ** 2) * 70  # 2乗することで、ミスが多いほど急激にスコアが下がる

            # 2. タイミング正確性スコア (30点満点)
            timing_score = 0
            if timing_errors:
                avg_abs_error = np.mean(np.abs(timing_errors))
                timing_accuracy = max(0, 1 - (avg_abs_error / NOTE_MATCHING_THRESHOLD_SEC)) ** 1.5
                timing_score = timing_accuracy * 30
            
            # 3. 余分なノートに対するペナルティ
            extra_notes = len(adjusted_notes_user) - len(matches)
            penalty = extra_notes * 1  # 1ノートあたり1点減点

            score = max(0, pitch_score + timing_score - penalty)  # 0点未満にはならないように

        stats = {
            "score": score,
            "total_ref_notes": total_ref_notes,
            "matched_notes": len(matches),
            "average_error": np.mean(timing_errors) if timing_errors else 0,
            "average_absolute_error": np.mean(np.abs(timing_errors)) if timing_errors else 0,
            "std_deviation": np.std(timing_errors) if timing_errors else 0,
            "offset": find_best_offset(notes_ref, notes_user) if notes_user else 0
        }

        fig = create_piano_roll_heatmap(notes_ref, adjusted_notes_user, matches)
        
        buf = io.BytesIO()
        fig.savefig(buf, format='png', bbox_inches='tight', facecolor='#1a202c')
        buf.seek(0)
        img_base64 = base64.b64encode(buf.getvalue()).decode('utf-8')
        img_uri = f"data:image/png;base64,{img_base64}"
        plt.close(fig)

        return jsonify({"stats": stats, "image": img_uri})

    except Exception as e:
        print(f"Error during comparison: {e}")
        import traceback
        traceback.print_exc()
        return jsonify({"error": "An internal error occurred during comparison."}), 500

if __name__ == '__main__':
    app.run(debug=True, port=5001, host='0.0.0.0')