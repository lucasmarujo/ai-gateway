import hmac
import os
from typing import Annotated, Literal

from fastapi import FastAPI, Header, HTTPException
from fastembed import TextEmbedding
from pydantic import BaseModel, Field, StringConstraints

MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
TOKEN = os.environ["EMBEDDINGS_INTERNAL_TOKEN"]
if len(TOKEN) < 32:
    raise RuntimeError("EMBEDDINGS_INTERNAL_TOKEN must contain at least 32 characters.")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
encoder = TextEmbedding(
    model_name=MODEL,
    cache_dir=os.environ.get("FASTEMBED_CACHE_PATH"),
    threads=2,
)
EmbeddingText = Annotated[str, StringConstraints(min_length=1, max_length=2000)]


class EmbeddingRequest(BaseModel):
    kind: Literal["query", "passage"]
    inputs: list[EmbeddingText] = Field(min_length=1, max_length=8)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ready"}


@app.post("/embed")
def embed(payload: EmbeddingRequest, authorization: Annotated[str, Header()] = "") -> dict:
    if not hmac.compare_digest(authorization.encode(), f"Bearer {TOKEN}".encode()):
        raise HTTPException(status_code=401, detail="Unauthorized")

    encode = encoder.query_embed if payload.kind == "query" else encoder.passage_embed
    vectors = [vector.tolist() for vector in encode(payload.inputs, batch_size=8)]
    return {"model": MODEL, "vectors": vectors}
