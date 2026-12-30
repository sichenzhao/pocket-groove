import unittest
import numpy as np
from drum_audio import align, prepare


class DrumAudioTests(unittest.TestCase):
    def test_quiet_and_opposite_phase(self):
        x = np.array([0., .03, -.02], dtype=np.float32)
        stereo = np.column_stack((x, -x))
        np.testing.assert_allclose(prepare(stereo), x * 30, atol=1e-6)
        self.assertAlmostEqual(float(stereo.max()), .03)

    def test_silence_and_normal_level(self):
        for x in (np.zeros(100), np.array([.7, -.3])):
            np.testing.assert_array_equal(prepare(x), x)

    def test_local_attack_only(self):
        x = np.zeros(1000)
        x[200:230] = .6
        self.assertEqual(align({35:[.19,.4]}, x, 1000), {35:[.2,.4]})
