import unittest

import harness  # noqa: F401
import edit
import parse


class Table(unittest.TestCase):
    def test_escaped_pipe_stays_in_one_cell(self):
        self.assertEqual(parse.table("| a | b |\n|---|---|\n| x \\| y | 2 |"), [["x | y", "2"]])

    def test_rewriting_a_row_keeps_the_escaped_pipe(self):
        line = "| x \\| y | 2 | [[a|b]] |"
        self.assertEqual(edit._set_cells(line, {1: "3"}), "| x \\| y | 3 | [[a|b]] |")

    def test_impossible_dates_are_ignored(self):
        self.assertIsNone(parse.parse_event_when("13-40", 2026, 12))
        self.assertIsNone(parse.parse_event_when("02-30 14:00", 2026, 12))
        self.assertIsNone(parse.parse_event_when("12-30 25:99", 2026, 12))
        self.assertIsNone(parse.todo_item("13-40 서류 내기", False, parse.Postings(), 2026)["date"])


if __name__ == "__main__":
    unittest.main()
