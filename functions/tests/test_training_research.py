import json
import os
import unittest
from datetime import date, timedelta
from unittest.mock import patch
from urllib.parse import unquote_plus

from lib import training_research as research


TODAY = date(2026, 12, 22)
REVIEW = {"source": "MED", "id": "12345678", "title": "Weekly volume &amp; frequency",
          "abstractText": "<b>Review abstract.</b> " * 30, "firstPublicationDate": "2026-11-01",
          "pubTypeList": {"pubType": ["Journal Article", "Meta-Analysis"]}}


class TrainingResearchTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, {"APP_ENV": "production"}, clear=True).start()
        self.connection = patch.object(research, "HTTPSConnection").start()
        self.response = self.connection.return_value.getresponse.return_value
        self.response.status = 200
        research._fetch.cache_clear()
        self.addCleanup(research._fetch.cache_clear)

    def records(self, *rows):
        self.response.read.return_value = json.dumps({"resultList": {"result": rows}}).encode()

    def test_public_query_only_and_no_abstract_in_saved_metadata(self):
        self.records(REVIEW, REVIEW)
        prompt, result = research.training_research("muscle_gain", TODAY)
        self.assertIn("Review abstract.", prompt)
        self.assertNotIn("<b>", prompt)
        self.assertEqual(result, {"checked": "2026-12-22", "status": "found", "studies": [
            {"pmid": "12345678", "title": "Weekly volume & frequency", "published": "2026-11-01"}]})
        self.connection.assert_called_once_with("www.ebi.ac.uk", timeout=6)
        query = unquote_plus(self.connection.return_value.request.call_args.args[1])
        self.assertIn("TITLE:hypertrophy", query)
        self.assertIn("FIRST_PDATE", query)
        self.assertIn("2026-12-22", query)
        research.training_research("muscle_gain", TODAY)
        self.connection.assert_called_once()
        research.training_research("muscle_gain", TODAY + timedelta(days=1))
        self.assertEqual(self.connection.call_count, 2)
        research.training_research("private notes", TODAY)
        self.assertNotIn("private", unquote_plus(self.connection.return_value.request.call_args.args[1]))

    def test_rejects_bad_ids_retractions_and_ineligible_studies(self):
        self.records(*({**REVIEW, **change} for change in [
            {"source": "PPR"}, {"id": "123/evil"}, {"abstractText": ""}, {"title": "Children and sports"},
            {"firstPublicationDate": "2010-05-05"}, {"firstPublicationDate": "2027-01-01"},
            {"pubTypeList": {"pubType": ["Meta-Analysis", "Retracted Publication"]}},
            {"pubTypeList": {"pubType": ["Editorial"]}}]))
        self.assertEqual(research.training_research("endurance", TODAY)[1]["status"], "empty")

    def test_transient_error_retries_only_public_lookup_and_caches_success(self):
        self.records(REVIEW)
        self.response.read.side_effect = [TimeoutError(), self.response.read.return_value]
        prompt, result = research.training_research("muscle_gain", TODAY)
        self.assertIn("Review abstract.", prompt)
        self.assertEqual(result["status"], "found")
        self.connection.assert_called_with("www.ebi.ac.uk", timeout=12)
        first, second = self.connection.return_value.request.call_args_list
        self.assertEqual(first.args[1].replace("pageSize=25", "pageSize=12"), second.args[1])
        self.assertEqual(research.training_research("muscle_gain", TODAY), (prompt, result))
        self.assertEqual(self.connection.call_count, 2)

    def test_rejected_queries_are_not_retried_or_cached(self):
        for status in (302, 400, 429):
            self.response.status = status
            self.assertEqual(research.training_research("general", TODAY)[1]["status"], "unavailable")
        self.assertEqual(self.connection.call_count, 3)

    def test_persistent_failures_do_not_block_generation_or_cache_failure(self):
        self.response.status = 503
        self.assertEqual(research.training_research("general", TODAY)[1]["status"], "unavailable")
        self.response.status = 200
        self.response.read.side_effect = [TimeoutError(), TimeoutError(), b"not json", b"not json",
                                          b"x" * 2_000_001, b"x" * 2_000_001]
        for _ in range(3):
            prompt, result = research.training_research("general", TODAY)
            self.assertIn("Do not claim", prompt)
            self.assertEqual(result["studies"], [])
        self.assertEqual(self.connection.return_value.close.call_count, 8)

    def test_mock_and_test_runs_do_not_access_the_internet(self):
        for key, value in (("APP_ENV", "test"), ("AI_MOCK_ENABLED", "true"), ("FUNCTIONS_EMULATOR", "true")):
            with patch.dict(os.environ, {key: value}):
                self.assertEqual(research.training_research("general", TODAY), ("", None))
        self.connection.assert_not_called()
