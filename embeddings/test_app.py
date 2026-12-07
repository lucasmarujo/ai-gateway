import importlib
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException
from pydantic import ValidationError

TOKEN = "test-token-for-embedding-service-1000000000"


class EmbeddingServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.encoder = Mock()
        with patch.dict("os.environ", {"EMBEDDINGS_INTERNAL_TOKEN": TOKEN}), patch(
            "fastembed.TextEmbedding", return_value=cls.encoder
        ):
            cls.service = importlib.import_module("app")

    def setUp(self):
        self.encoder.reset_mock()

    def test_requires_service_authentication(self):
        payload = self.service.EmbeddingRequest(kind="query", inputs=["pedido"])
        with self.assertRaises(HTTPException) as error:
            self.service.embed(payload, "Bearer invalid")
        self.assertEqual(401, error.exception.status_code)
        self.encoder.query_embed.assert_not_called()

    def test_query_and_passages_use_separate_encoder_operations(self):
        vector = Mock()
        vector.tolist.return_value = [0.25, 0.75]
        for kind, operation in (
            ("query", self.encoder.query_embed),
            ("passage", self.encoder.passage_embed),
        ):
            operation.return_value = [vector]
            payload = self.service.EmbeddingRequest(kind=kind, inputs=["pedido"])
            result = self.service.embed(payload, "Bearer " + TOKEN)
            self.assertEqual([[0.25, 0.75]], result["vectors"])
            self.assertEqual(self.service.MODEL, result["model"])
            operation.assert_called_once_with(["pedido"], batch_size=8)

    def test_rejects_oversized_batch_and_text(self):
        for inputs in (["x"] * 9, ["x" * 2001], []):
            with self.subTest(size=len(inputs)), self.assertRaises(ValidationError):
                self.service.EmbeddingRequest(kind="passage", inputs=inputs)
