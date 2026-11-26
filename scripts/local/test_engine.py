import unittest

import mlx.core as mx

from engine import SharedEncoder


class SharedEncoderTest(unittest.TestCase):
    def test_the_same_input_is_encoded_once_and_any_other_input_again(self):
        calls = []

        def encoder(mel):
            calls.append(mel)
            return mel * 2

        shared = SharedEncoder(encoder)
        a, b = mx.ones((1, 4, 3)), mx.zeros((1, 4, 3))
        first = shared(a)
        self.assertTrue(mx.array_equal(shared(mx.ones((1, 4, 3))), first).item())  # equal content, not the same array
        self.assertEqual(len(calls), 1)
        self.assertTrue(mx.array_equal(shared(b), b).item())
        self.assertTrue(mx.array_equal(shared(a), first).item())  # the last two inputs are kept
        self.assertEqual(len(calls), 2)
        # Same content in another shape or type is another input, and a third input pushes the oldest out.
        shared(a.reshape(1, 3, 4)); shared(a.astype(mx.float16))
        self.assertEqual(len(calls), 4)
        shared(a)
        self.assertEqual(len(calls), 5)

    def test_other_attributes_are_the_encoder_s(self):
        class Encoder:
            blocks = ['x']

            def __call__(self, mel):
                return mel

        self.assertEqual(SharedEncoder(Encoder()).blocks, ['x'])


if __name__ == '__main__':
    unittest.main()
