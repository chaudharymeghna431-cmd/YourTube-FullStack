import assert from "node:assert/strict";
import test from "node:test";
import {
  detectLanguage,
  translateComment,
  translateWithGoogle,
} from "../controllers/comment.js";

const API_KEY_ENV = "GOOGLE_TRANSLATE_API_KEY";

const withProvider = async (apiKey, fetchImplementation, run) => {
  const originalApiKey = process.env[API_KEY_ENV];
  const originalFetch = globalThis.fetch;
  if (apiKey === undefined) delete process.env[API_KEY_ENV];
  else process.env[API_KEY_ENV] = apiKey;
  globalThis.fetch = fetchImplementation;

  try {
    await run();
  } finally {
    if (originalApiKey === undefined) delete process.env[API_KEY_ENV];
    else process.env[API_KEY_ENV] = originalApiKey;
    globalThis.fetch = originalFetch;
  }
};

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  async json() {
    return body;
  },
});

test("language detection uses the detect endpoint and reads the detection response", async () => {
  await withProvider(
    "test-key",
    async (url, options) => {
      assert.equal(
        url,
        "https://translation.googleapis.com/language/translate/v2/detect"
      );
      assert.equal(options.headers["x-goog-api-key"], "test-key");
      assert.deepEqual(JSON.parse(options.body), { q: "Bonjour" });
      return jsonResponse({
        data: { detections: [[{ language: "fr", confidence: 0.99 }]] },
      });
    },
    async () => {
      assert.deepEqual(await detectLanguage("Bonjour"), {
        language: "fr",
        status: "detected",
      });
    }
  );
});

test("translation uses the v2 translate endpoint and parses translated text", async () => {
  await withProvider(
    "test-key",
    async (url, options) => {
      assert.equal(
        url,
        "https://translation.googleapis.com/language/translate/v2"
      );
      assert.equal(options.headers["x-goog-api-key"], "test-key");
      assert.deepEqual(JSON.parse(options.body), {
        q: "Hello",
        target: "es",
        format: "text",
      });
      return jsonResponse({
        data: {
          translations: [
            { translatedText: "Hola", detectedSourceLanguage: "en" },
          ],
        },
      });
    },
    async () => {
      const response = await translateWithGoogle({
        q: "Hello",
        target: "es",
        format: "text",
      });
      assert.equal(response.translations[0].translatedText, "Hola");
      assert.equal(
        response.translations[0].detectedSourceLanguage,
        "en"
      );
    }
  );
});

test("provider errors and invalid JSON are reported without exposing the API key", async () => {
  await withProvider(
    "test-secret",
    async () => jsonResponse({ error: { message: "API access denied." } }, 403),
    async () => {
      await assert.rejects(
        translateWithGoogle({ q: "Hello", target: "es" }),
        (error) => {
          assert.match(error.message, /API access denied/);
          assert.doesNotMatch(error.message, /test-secret/);
          return true;
        }
      );
    }
  );

  await withProvider(
    "test-secret",
    async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new Error("not JSON");
      },
    }),
    async () => {
      await assert.rejects(
        translateWithGoogle({ q: "Hello", target: "es" }),
        /invalid JSON \(HTTP 200\)/
      );
    }
  );
});

test("missing provider key names the required environment variable", async () => {
  await withProvider(
    undefined,
    async () => {
      throw new Error("fetch should not be called");
    },
    async () => {
      assert.deepEqual(await detectLanguage("Bonjour"), {
        language: "und",
        status: "not_configured",
      });
      const response = {
        statusCode: null,
        body: null,
        status(statusCode) {
          this.statusCode = statusCode;
          return this;
        },
        json(body) {
          this.body = body;
          return this;
        },
      };
      await translateComment(
        {
          body: { targetLanguage: "es" },
          params: { id: "comment-1" },
          user: { _id: "user-1" },
        },
        response
      );
      assert.equal(response.statusCode, 503);
      assert.match(response.body.message, /GOOGLE_TRANSLATE_API_KEY/);
      await assert.rejects(
        translateWithGoogle({ q: "Hello", target: "es" }),
        /GOOGLE_TRANSLATE_API_KEY/
      );
    }
  );
});
