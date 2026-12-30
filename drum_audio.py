"""Prepare a private analysis copy and align ADTOF events to sharp attacks."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf


def prepare(samples):
    if samples.ndim == 2:
        mono = samples.mean(axis=1)
        # Anti-phase stereo can cancel the entire kit during mono conversion.
        levels = np.mean(samples**2, axis=0)
        if np.mean(mono**2) < .04 * levels.max():
            mono = samples[:, levels.argmax()].copy()
    else:
        mono = samples.copy()
    peak = np.max(np.abs(mono))
    if .001 < peak < .5:
        mono *= min(32, .9 / peak)
    return mono


def align(peaks, mono, rate):
    # Search within 14 ms of the prediction, without imposing a tempo grid.
    hop = max(1, round(rate * .002))
    frames = mono[:len(mono)//hop*hop].reshape(-1, hop)
    energy = np.sqrt(np.mean(frames**2, axis=1))
    rise = np.diff(energy, prepend=0)
    result = {}
    for pitch, times in peaks.items():
        aligned = []
        for t in times:
            center = round(t * rate / hop)
            lo, hi = max(0, center-7), min(len(rise), center+8)
            if hi > lo:
                i = lo + np.argmax(rise[lo:hi])
                candidate = i * hop / rate
                if rise[i] > max(.002, .6 * energy[i]) and abs(candidate-t) <= .014:
                    t = float(candidate)
            aligned.append(t)
        result[pitch] = aligned
    return result


def refine(activations, mono, rate):
    """Use weak model peaks only where a local attack and spectrum agree."""
    from adtof_pytorch.post_processing import PeakPicker
    peaks = PeakPicker().pick(activations)[0]
    weak = PeakPicker([1, .14, .09, .09, 1]).pick(activations)[0]
    result = {35:peaks[35], 49:peaks[49], 38:[], 42:[], 47:[], 43:[]}
    events = sorted((t,p,strong) for strong,group in enumerate((weak,peaks))
                    for p in (38,42,47) for t in group[p])
    length = round(.11*rate)
    window = np.hanning(length)
    size = 1 << (length-1).bit_length()
    hz = np.fft.rfftfreq(size, 1/rate)
    mid, high = np.searchsorted(hz, [350,4000])
    j = 0
    while j < len(events):
        start = j
        while j < len(events) and events[j][0]-events[start][0] <= .021:
            j += 1
        group = events[start:j]
        strong = {p:t for t,p,s in group if s}
        candidates = {p:t for t,p,s in group}
        t = min(strong.values() or candidates.values())
        idx = round(t*rate)
        x = mono[idx:idx+length]
        if len(x) < length:
            x = np.pad(x,(0,length-len(x)))
        power = abs(np.fft.rfft(x*window,size))**2
        power /= power.sum()+1e-15
        k = np.argmax(power[:mid])
        freq = hz[k]
        tone = power[max(0,k-3):k+4].sum()
        body, hiss = power[mid:high].sum(), power[high:].sum()
        before = mono[max(0,idx-round(.04*rate)):max(0,idx-round(.012*rate))]
        attack = np.mean(x[:round(.035*rate)]**2) > max(1e-7, 2*np.mean(before**2) if before.size else 0)
        # A narrow sustained resonance suggests a tom. Snare wires also
        # contribute broadband energy in the midrange, even with a hat.
        tom = 78 <= freq <= 260 and tone > .48 and body < .04
        snare = body > .04 and hiss > .035 and 38 in candidates
        chosen = dict(strong)
        if tom and (47 in strong or (attack and 47 in candidates)):
            chosen[47] = candidates[47]
            if body < .025 and 47 in strong:
                chosen.pop(38,None)
        elif snare and (attack or 38 in strong) and hiss < .6:
            chosen[38] = candidates[38]
            if 38 in strong or tone > .35:
                chosen.pop(47,None)
        if hiss > .72 and power[:mid].sum() < .035 and 42 in candidates and (attack or 42 in strong):
            chosen = {42:candidates[42]}
        elif 42 in candidates and tom and attack and hiss > .02:
            chosen[42] = candidates[42]
        elif tom and hiss < .003:
            chosen.pop(42,None)
        for p,when in chosen.items():
            if p == 47 and 75 <= freq < 135 and tone > .22:
                p = 43
            result[p].append(when)
    return result


def transcribe(source, output):
    from adtof_pytorch import transcribe_to_midi
    from adtof_pytorch.post_processing import activations_to_pretty_midi

    samples, rate = sf.read(source, dtype="float32")
    mono = prepare(samples)
    del samples
    with TemporaryDirectory(dir=Path(output).parent) as folder:
        analysis = Path(folder) / "mono.wav"
        sf.write(analysis, mono, rate, subtype="FLOAT")
        activations = transcribe_to_midi(analysis, output, device="cpu", return_activations=True)
    peaks = refine(activations, mono, rate)
    midi = activations_to_pretty_midi(align(peaks, mono, rate), velocity=100,
                                      note_duration=.015, program=1, is_drum=True)
    midi.write(str(output))


if __name__ == "__main__":
    transcribe(*sys.argv[1:])
