"""Compare reference and predicted drum MIDI with an optional recording offset in seconds."""
import argparse
import pretty_midi

GROUPS = {"kick":(35,36), "snare":(37,38,40), "high_tom":(47,48,50), "low_tom":(41,43,45),
          "hat":(42,44,46,22,26), "cymbal":(49,51,52,53,55,57,59)}


def read(path):
    tracks = pretty_midi.PrettyMIDI(path).instruments
    drums = [t for t in tracks if t.is_drum] or tracks
    return [n for track in drums for n in track.notes]


def compare(reference, prediction, offset=0):
    errors = []
    total = 0
    for name, pitches in GROUPS.items():
        ref = sorted(n.start+offset for n in reference if n.pitch in pitches)
        pred = sorted(n.start for n in prediction if n.pitch in pitches)
        total += len(ref)+len(pred)
        i = hits = 0
        for t in pred:
            while i < len(ref) and ref[i] < t-.05:
                i += 1
            if i < len(ref) and abs(ref[i]-t) <= .05:
                errors.append(abs(ref[i]-t))
                hits += 1
                i += 1
        print(name, 'matched', hits, 'missed', len(ref)-hits, 'extra', len(pred)-hits)
    if total:
        print('F1', round(2*len(errors)/total, 4))
    if errors:
        print('MAE (ms)', round(1000*sum(errors)/len(errors), 2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reference')
    parser.add_argument('prediction')
    parser.add_argument('--offset', type=float, default=0)
    args = parser.parse_args()
    compare(read(args.reference), read(args.prediction), args.offset)
