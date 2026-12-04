"""Offline tests for a cosmetic suggestion based on confirmed measurements."""

import unittest

from lib.training_avatar import avatar_options, avatar_suggestion, composition_directions


def reading(day, muscle=30, fat=25, *, source="Scale A", method="bia",
            muscle_key="muscle_mass_kg", muscle_unit="kg"):
    return {"measured_at": day, "source_name": source, "method": method, "metrics": [
        {"key": muscle_key, "unit": muscle_unit, "value": muscle},
        {"key": "body_fat_pct", "unit": "%", "value": fat},
    ]}


class TrainingAvatarTests(unittest.TestCase):
    def directions(self, *entries):
        return composition_directions(entries, "2026-12-01", "2026-12-04")

    def test_compatible_dates_with_same_day_repeats_and_no_raw_values(self):
        result = self.directions(reading("2026-11-30"), reading("2026-12-02", 31, 22),
                                 reading("2026-12-02", 33, 24), reading("2026-12-05"))
        self.assertEqual(result, {"muscle": "up", "muscle_unit": "kg",
                                  "fat": "down", "fat_unit": "%", "latest": "2026-12-02"})

    def test_missing_and_incompatible_data(self):
        first = reading("2026-11-30")
        for latest in (
            reading("2026-12-02", source="Scale B"), reading("2026-12-02", method="isak"),
            reading("2026-12-02", muscle_unit="lb"),
            reading("2026-12-02", muscle_key="skeletal_muscle_kg"),
            reading("2026-12-02", muscle=float("nan")), reading("2026-12-02", fat=101),
            reading("2026-12-02", muscle=True), reading("2026-12-32"),
            reading(None), reading("2026-12-05"), reading("2026-11-30", 32, 24),
            {**reading("2026-12-02"), "metrics": first["metrics"][:1]},
        ):
            with self.subTest(latest=latest):
                self.assertIsNone(self.directions(first, latest))
        self.assertIsNone(self.directions())
        self.assertIsNone(self.directions(reading("2026-08-01"), reading("2026-12-02")))
        self.assertIsNone(self.directions(first, reading("2026-12-02"),
                                          reading("2026-12-03", source="Scale B")))

    def test_age_bands_do_not_infer_style_and_explicit_choice_wins(self):
        for age, band in [(20, "20-34"), (34, "20-34"), (35, "35-54"), (55, "55-69"),
                          (70, "70-mas"), (91, "70-mas"), (None, "20-34"),
                          ("70", "20-34"), (True, "20-34"), (54.5, "20-34")]:
            with self.subTest(age=age):
                fallback, levels, signals = avatar_options({"age": age, "biological_sex": "female"}, None)
                self.assertEqual(fallback, {"avatar_id": "hombre-" + band, "level": 1})
                self.assertEqual(levels, [1])
                self.assertIsNone(signals)
        selected = {"avatar_id": "mujer-20-34"}
        self.assertEqual(avatar_options({"age": 70, "training_avatar": selected}, None)[0],
                         {**selected, "level": 1})

    def test_level_uses_paired_directions_and_does_not_reuse_accepted_dates(self):
        signals = self.directions(reading("2026-11-30"), reading("2026-12-02", 31, 26))
        selected = {"avatar_id": "mujer-20-34", "level": 8}
        fallback, levels, compact = avatar_options({"training_avatar": selected}, signals)
        self.assertEqual(fallback, selected)
        self.assertEqual(levels, [8, 9])
        self.assertNotIn("latest", compact)
        self.assertEqual(avatar_options({"training_avatar": {**selected, "level": 10}}, signals)[1], [10])
        self.assertEqual(avatar_options({"training_avatar": {**selected, "avatar_id": "mujer-35-54"}}, signals)[1], [8])
        self.assertEqual(avatar_options({"training_avatar": {**selected, "accepted_through": "2026-12-02"}}, signals),
                         (selected, [8], None))

    def test_provider_cannot_invent_avatar_level_or_fields(self):
        fallback = {"avatar_id": "mujer-70-mas", "level": 3}
        valid = {**fallback, "level": 4}
        self.assertEqual(avatar_suggestion(valid, fallback, [3, 4]), valid)
        for invalid in (None, [], "text", {**valid, "avatar_id": "mujer-70+"}, {**valid, "avatar_id": "hombre-70-mas"},
                        {**valid, "level": True}, {**valid, "level": 4.0}, {**valid, "level": "4"},
                        {**valid, "level": 0}, {**valid, "level": 11}, {**valid, "level": 10},
                        {**valid, "reason": "invented"}, {"level": 4}):
            with self.subTest(invalid=invalid):
                self.assertEqual(avatar_suggestion(invalid, fallback, [3, 4]), fallback)
