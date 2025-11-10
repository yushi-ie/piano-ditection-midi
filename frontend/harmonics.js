document.addEventListener('DOMContentLoaded', () => {
    // --- UI Elements ---
    const acquisitionModeBtn = document.getElementById('acquisition-mode-btn');
    const simulationModeBtn = document.getElementById('simulation-mode-btn');
    const statusDisplay = document.getElementById('status-display');
    const profileContent = document.getElementById('profile-content');
    const transposeUpBtn = document.getElementById('transpose-up');
    const transposeDownBtn = document.getElementById('transpose-down');
    const transposeValueSpan = document.getElementById('transpose-value');

    // --- App State ---
    let currentMode = 'acquisition';
    let harmonicProfile = {};
    let currentlyPressedNotes = {};
    let activeOscillators = {};
    let transposeValue = 0;

    // --- Audio Context ---
    let audioCtx; // Initialized on first user gesture

    // --- Transpose Controls ---
    transposeUpBtn.addEventListener('click', () => {
        transposeValue++;
        transposeValueSpan.textContent = transposeValue;
    });
    transposeDownBtn.addEventListener('click', () => {
        transposeValue--;
        transposeValueSpan.textContent = transposeValue;
    });

    // --- Mode Switching ---
    function switchMode(newMode) {
        currentMode = newMode;
        stopAllOscillators();
        currentlyPressedNotes = {};

        if (newMode === 'acquisition') {
            acquisitionModeBtn.classList.add('active');
            simulationModeBtn.classList.remove('active');
            statusDisplay.textContent = '倍音獲得モード: MIDIキーボードで音を重ねて倍音を作成します。';
        } else {
            simulationModeBtn.classList.add('active');
            acquisitionModeBtn.classList.remove('active');
            statusDisplay.textContent = '倍音シミュレーションモード: MIDIキーボードで獲得した倍音を再生します。';
        }
        console.log(`Mode switched to ${newMode}`);
    }
    acquisitionModeBtn.addEventListener('click', () => switchMode('acquisition'));
    simulationModeBtn.addEventListener('click', () => switchMode('simulation'));

    // --- Web MIDI API Initialization ---
    if (navigator.requestMIDIAccess) {
        navigator.requestMIDIAccess().then(onMIDISuccess, onMIDIFailure);
    } else {
        statusDisplay.textContent = 'お使いのブラウザはWeb MIDI APIをサポートしていません。';
    }

    function onMIDISuccess(midiAccess) {
        statusDisplay.textContent = 'MIDIデバイスの準備ができました。';
        midiAccess.inputs.forEach(input => input.onmidimessage = getMIDIMessage);
    }

    function onMIDIFailure() {
        statusDisplay.textContent = 'MIDIデバイスの初期化に失敗しました。';
    }

    // --- MIDI Message Handler ---
    function getMIDIMessage(message) {
        const [command, originalNote, velocity] = message.data;
        const note = originalNote + transposeValue; // Apply transpose

        if (command === 144 && velocity > 0) {
            noteOn(note, velocity);
        } else if (command === 128 || (command === 144 && velocity === 0)) {
            noteOff(note);
        }
    }

    // --- Note Handling Logic ---
    function noteOn(note, velocity) {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (audioCtx.state === 'suspended') {
            audioCtx.resume();
        }

        console.log(`Note On: ${note}, Mode: ${currentMode}`);
        currentlyPressedNotes[note] = velocity;

        if (currentMode === 'acquisition') {
            if (!harmonicProfile[note]) {
                harmonicProfile[note] = { harmonicFreq: 0, count: 0 };
            }
            harmonicProfile[note].count++;
            updateAcquisitionSound();
        } else {
            handleSimulationModeOn(note, velocity);
        }
        updateDisplays();
    }

    function noteOff(note) {
        console.log(`Note Off: ${note}, Mode: ${currentMode}`);
        stopNote(note);
        delete currentlyPressedNotes[note];

        if (currentMode === 'acquisition' && Object.keys(currentlyPressedNotes).length > 0) {
            updateAcquisitionSound();
        }
        updateDisplays();
    }

    // --- Sound Logic ---

    function updateAcquisitionSound() {
        const pressedNotes = Object.keys(currentlyPressedNotes).map(Number);
        if (pressedNotes.length === 0) return;

        const totalFreq = pressedNotes.reduce((sum, note) => sum + midiNoteToFrequency(note), 0);
        const averageFreq = totalFreq / pressedNotes.length;

        pressedNotes.forEach(note => {
            if (harmonicProfile[note]) {
                harmonicProfile[note].harmonicFreq = averageFreq;
            }
            const fundamentalFreq = midiNoteToFrequency(note);
            const velocity = currentlyPressedNotes[note];
            playNote(note, fundamentalFreq, averageFreq, harmonicProfile[note].count, velocity);
        });
    }

    function handleSimulationModeOn(note, velocity) {
        const profile = harmonicProfile[note];
        const fundamentalFreq = midiNoteToFrequency(note);
        if (profile && profile.harmonicFreq > 0) {
            playNote(note, fundamentalFreq, profile.harmonicFreq, profile.count, velocity);
        } else {
            playNote(note, fundamentalFreq, 0, 0, velocity);
        }
    }

    function playNote(note, fundamentalFreq, harmonicFreq, count, velocity) {
        stopNote(note);

        // --- Fundamental Tone (with improved dynamics) ---
        const velocityCurve = Math.pow(velocity / 127, 2); // Exponential curve for better dynamics
        const fundamentalGain = audioCtx.createGain();
        fundamentalGain.gain.setValueAtTime(0.5 * velocityCurve, audioCtx.currentTime);
        fundamentalGain.connect(audioCtx.destination);

        const fundamentalOsc = audioCtx.createOscillator();
        fundamentalOsc.type = 'sine';
        fundamentalOsc.frequency.setValueAtTime(fundamentalFreq, audioCtx.currentTime);
        fundamentalOsc.connect(fundamentalGain);
        fundamentalOsc.start();

        let newOscillators = [fundamentalOsc];

        // --- Harmonic Tones ---
        if (harmonicFreq > 0) {
            const baseHarmonicGain = Math.min(0.25, 0.06 * count) * velocityCurve;

            // --- Harmonic 1 ---
            const harmonicGain1 = audioCtx.createGain();
            harmonicGain1.gain.setValueAtTime(baseHarmonicGain, audioCtx.currentTime);
            harmonicGain1.connect(audioCtx.destination);
            const harmonicOsc1 = audioCtx.createOscillator();
            harmonicOsc1.type = 'sawtooth';
            harmonicOsc1.frequency.setValueAtTime(harmonicFreq, audioCtx.currentTime);
            harmonicOsc1.connect(harmonicGain1);
            harmonicOsc1.start();
            newOscillators.push(harmonicOsc1);

            // --- Harmonic 2 (Octave up) ---
            const harmonicGain2 = audioCtx.createGain();
            harmonicGain2.gain.setValueAtTime(baseHarmonicGain * 0.6, audioCtx.currentTime);
            harmonicGain2.connect(audioCtx.destination);
            const harmonicOsc2 = audioCtx.createOscillator();
            harmonicOsc2.type = 'sawtooth';
            harmonicOsc2.frequency.setValueAtTime(harmonicFreq * 2, audioCtx.currentTime);
            harmonicOsc2.connect(harmonicGain2);
            harmonicOsc2.start();
            newOscillators.push(harmonicOsc2);

            // --- Harmonic 3 (Octave and a fifth up) ---
            const harmonicGain3 = audioCtx.createGain();
            harmonicGain3.gain.setValueAtTime(baseHarmonicGain * 0.3, audioCtx.currentTime);
            harmonicGain3.connect(audioCtx.destination);
            const harmonicOsc3 = audioCtx.createOscillator();
            harmonicOsc3.type = 'sawtooth';
            harmonicOsc3.frequency.setValueAtTime(harmonicFreq * 3, audioCtx.currentTime);
            harmonicOsc3.connect(harmonicGain3);
            harmonicOsc3.start();
            newOscillators.push(harmonicOsc3);
        }

        activeOscillators[note] = newOscillators;
    }

    function stopNote(note) {
        if (activeOscillators[note]) {
            activeOscillators[note].forEach(osc => osc.stop());
            delete activeOscillators[note];
        }
    }

    function stopAllOscillators() {
        Object.keys(activeOscillators).forEach(note => stopNote(note));
    }

    // --- Utility & UI ---
    function midiNoteToFrequency(note) {
        return Math.pow(2, (note - 69) / 12) * 440;
    }

    function updateDisplays() {
        const simplifiedProfile = {};
        for (const note in harmonicProfile) {
            simplifiedProfile[note] = {
                harmonicFreq: parseFloat(harmonicProfile[note].harmonicFreq.toFixed(2)),
                count: harmonicProfile[note].count
            };
        }
        profileContent.textContent = JSON.stringify(simplifiedProfile, null, 2);
    }

    // Initial setup
    switchMode('acquisition');
    updateDisplays();
});
