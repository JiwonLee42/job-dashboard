"""할 일은 몰래 자르지 않는다."""
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import plan  # noqa: E402


class PlanLimits(unittest.TestCase):
    def test_too_many_or_too_long_is_refused(self):
        with mock.patch.object(plan, "_need_dir"):
            for tasks in (["일"] * 301, ["가" * 201]):
                with self.assertRaises(plan.PlanError):
                    plan.add_items(None, "", tasks)


if __name__ == "__main__":
    unittest.main()
