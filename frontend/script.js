// --- DOM要素の取得 ---
const midiInputSelect = document.getElementById('midi-inputs');
const sampleSelect = document.getElementById('sample-select');
const recordBtn = document.getElementById('record-btn');
const stopBtn = document.getElementById('stop-btn');
const statusDiv = document.getElementById('status');
const statusIcon = document.getElementById('status-icon');
const statusText = document.getElementById('status-text');
const resultDisplay = document.getElementById('result-display');
const resultPlaceholder = document.getElementById('result-placeholder');
const heatmapImg = document.getElementById('heatmap-img');
const statsContent = document.getElementById('stats-content');
const playSampleBtn = document.getElementById('play-sample-btn');
const playUserBtn = document.getElementById('play-user-btn');
const scoreValue = document.getElementById('score-value');

// --- グローバル変数 ---
const API_BASE_URL = '';
let activeInput = null;
let isRecording = false;
let userNotes = [];
let openNotes = {};
let samplesData = [];
let lastUserPerformance = [];
let synth = null;

// --- 初期化処理 ---
async function initialize() {
    try {
        await WebMidi.enable();
        console.log("WebMidi.js enabled!");
        setupMidiInputs();
        await loadSamples();
        recordBtn.disabled = false;
    } catch (err) {
        console.error("Could not enable WebMidi.js.", err);
        updateStatus("MIDIデバイスの有効化に失敗", "error");
        alert("MIDIデバイスを有効化できませんでした。ブラウザがWeb MIDI APIをサポートしているか確認してください（Google Chromeを推奨）。");
    }
}

function setupMidiInputs() {
    if (WebMidi.inputs.length < 1) {
        midiInputSelect.innerHTML = "<option>MIDIデバイスが見つかりません</option>";
        return;
    }
    midiInputSelect.innerHTML = "";
    WebMidi.inputs.forEach(input => {
        midiInputSelect.innerHTML += `<option value="${input.id}">${input.name}</option>`;
    });
    activeInput = WebMidi.inputs[0];
    addMidiListeners(activeInput);
    midiInputSelect.addEventListener('change', () => {
        if (activeInput) {
            activeInput.removeListener('noteon');
            activeInput.removeListener('noteoff');
        }
        activeInput = WebMidi.getInputById(midiInputSelect.value);
        addMidiListeners(activeInput);
    });
    midiInputSelect.disabled = false;
}

async function loadSamples() {
    try {
        const response = await fetch(`${API_BASE_URL}/samples`);
        if (!response.ok) throw new Error(`Server responded with ${response.status}`);
        samplesData = await response.json();

        if (samplesData.length < 1) {
            sampleSelect.innerHTML = "<option>見本曲がありません</option>";
            return;
        }
        
        sampleSelect.innerHTML = "";
        samplesData.forEach(sample => {
            sampleSelect.innerHTML += `<option value="${sample.filename}">${sample.filename}</option>`;
        });
        sampleSelect.disabled = false;
        playSampleBtn.disabled = false;
    } catch (err) {
        console.error("Could not load samples.", err);
        updateStatus("見本曲の読み込みに失敗", "error");
        sampleSelect.innerHTML = "<option>読み込み失敗</option>";
    }
}

// --- UI更新 ---
function updateStatus(text, type = 'info') {
    statusText.textContent = text;
    statusIcon.className = 'status-icon'; // reset
    if (type === 'recording') statusIcon.classList.add('recording');
    if (type === 'processing') statusIcon.classList.add('processing');
    if (type === 'success') statusIcon.classList.add('success');
}

// --- 音声再生 ---
function initializeSynth() {
    if (!synth) synth = new Tone.Synth().toDestination();
}

async function playNotes(notes, format = 'backend') {
    await Tone.start();
    initializeSynth();
    Tone.Transport.cancel();

    notes.forEach(note => {
        const startTime = format === 'backend' ? note[0] : note.startTime / 1000.0;
        const duration = format === 'backend' ? note[1] : note.duration / 1000.0;
        const pitch = format === 'backend' ? note[2] : note.pitch;
        const velocity = format === 'backend' ? note[3] / 127 : note.velocity;
        const noteName = Tone.Midi(pitch).toNote();
        synth.triggerAttackRelease(noteName, duration, `+${startTime}`, velocity);
    });

    Tone.Transport.start();
}

// --- イベントリスナー ---
function addMidiListeners(inputDevice) {
    inputDevice.addListener('noteon', e => {
        if (!isRecording) return;
        const { note, velocity } = e;
        openNotes[note.number] = { pitch: note.number, vel: velocity, startTime: performance.now() };
    });

    inputDevice.addListener('noteoff', e => {
        if (!isRecording || !openNotes[e.note.number]) return;
        const noteOn = openNotes[e.note.number];
        const duration = performance.now() - noteOn.startTime;
        userNotes.push({
            startTime: noteOn.startTime,
            duration: duration,
            pitch: noteOn.pitch,
            velocity: noteOn.vel
        });
        delete openNotes[e.note.number];
    });
}

recordBtn.addEventListener('click', () => {
    isRecording = true;
    userNotes = [];
    openNotes = {};
    recordBtn.disabled = true;
    stopBtn.disabled = false;
    midiInputSelect.disabled = true;
    sampleSelect.disabled = true;
    playSampleBtn.disabled = true;
    updateStatus("録音中...", "recording");
    resultPlaceholder.classList.remove('hidden');
    resultDisplay.classList.add('hidden');
});

stopBtn.addEventListener('click', () => {
    isRecording = false;
    recordBtn.disabled = false;
    stopBtn.disabled = true;
    midiInputSelect.disabled = false;
    sampleSelect.disabled = false;
    playSampleBtn.disabled = false;
    
    if (userNotes.length === 0) {
        updateStatus("ノートが録音されませんでした。");
        return;
    }
    
    const firstNoteTime = userNotes[0].startTime;
    lastUserPerformance = userNotes.map(note => ({
        ...note,
        startTime: note.startTime - firstNoteTime
    }));

    sendDataToBackend(lastUserPerformance);
});

playSampleBtn.addEventListener('click', () => {
    const selectedSample = samplesData.find(s => s.filename === sampleSelect.value);
    if (selectedSample) {
        updateStatus(`見本曲「${selectedSample.filename}」を再生中...`);
        playNotes(selectedSample.notes, 'backend');
    }
});

playUserBtn.addEventListener('click', () => {
    if (lastUserPerformance.length > 0) {
        updateStatus(`あなたの演奏を再生中...`);
        playNotes(lastUserPerformance, 'frontend');
    }
});

// --- バックエンド通信 ---
async function sendDataToBackend(notes) {
    updateStatus("評価中...", "processing");
    const requestBody = {
        sample_filename: sampleSelect.value,
        user_notes: notes
    };

    try {
        const response = await fetch(`${API_BASE_URL}/compare`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({ detail: "サーバーから無効な応答がありました。" }));
            throw new Error(errorData.detail || `サーバーエラー: ${response.status}`);
        }

        const result = await response.json();
        
        if (result.image) {
            displayResults(result);
            updateStatus("評価が完了しました！", "success");
        } else {
            updateStatus(result.message || "評価結果がありません。");
        }

    } catch (err) {
        console.error("Error during comparison:", err);
        updateStatus(`エラー: ${err.message}`, "error");
    }
}

function displayResults(result) {
    resultPlaceholder.classList.add('hidden');
    resultDisplay.classList.remove('hidden');
    heatmapImg.src = result.image;
    
    const stats = result.stats;
    scoreValue.textContent = stats.score.toFixed(1);

    statsContent.innerHTML = `
        <p><strong>お手本ノート数:</strong> <span>${stats.total_ref_notes}</span></p>
        <p><strong>マッチしたノート数:</strong> <span>${stats.matched_notes}</span></p>
        <p><strong>平均絶対誤差:</strong> <span>${stats.average_absolute_error.toFixed(3)} s</span></p>
        <p><strong>タイミングのばらつき (標準偏差):</strong> <span>${stats.std_deviation.toFixed(3)} s</span></p>
    `;
}

// --- アプリケーションの実行 ---
initialize();

window.addEventListener('beforeunload', () => {
    if (WebMidi.enabled) {
        WebMidi.disable();
    }
});