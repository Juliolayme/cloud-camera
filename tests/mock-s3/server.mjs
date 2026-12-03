/**
 * Minimal S3-compatible mock for local end-to-end tests ONLY (no auth, no signature checks).
 * Supports: CreateMultipartUpload, UploadPart, ListParts, CompleteMultipartUpload,
 * AbortMultipartUpload, ListMultipartUploads, HeadObject, GetObject, CORS preflight.
 * Parts are written to disk; objects are assembled by concatenation (like S3).
 *
 *   node tests/mock-s3/server.mjs <dataDir> [port]
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const dataDir = process.argv[2] ?? "./mock-s3-data";
const port = Number(process.argv[3] ?? 9000);
fs.mkdirSync(dataDir, { recursive: true });

/** uploadId -> { bucket, key, parts: Map<number, {etag,size,file}>, initiated } */
const uploads = new Map();

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Expose-Headers", "ETag, Content-Length");
  res.setHeader("Access-Control-Max-Age", "3600");
}

function xml(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/xml" });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`);
}

function error(res, status, code, msg) {
  xml(res, status, `<Error><Code>${code}</Code><Message>${msg}</Message></Error>`);
}

function parseTarget(url) {
  // path-style: /bucket/key...   (virtual-host not supported by the mock)
  const u = new URL(url, "http://localhost");
  const segs = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const bucket = segs.shift() ?? "";
  const key = segs.join("/");
  return { bucket, key, q: u.searchParams };
}

function objectPath(bucket, key) {
  const p = path.join(dataDir, "objects", bucket, key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function md5(buf) {
  return crypto.createHash("md5").update(buf).digest("hex");
}

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  const { bucket, key, q } = parseTarget(req.url);
  try {
    // ListMultipartUploads
    if (req.method === "GET" && q.has("uploads")) {
      const prefix = q.get("prefix") ?? "";
      const items = [...uploads.entries()]
        .filter(([, u]) => u.bucket === bucket && u.key.startsWith(prefix))
        .map(([id, u]) => `<Upload><Key>${u.key}</Key><UploadId>${id}</UploadId><Initiated>${u.initiated.toISOString()}</Initiated></Upload>`)
        .join("");
      return xml(res, 200, `<ListMultipartUploadsResult><Bucket>${bucket}</Bucket><IsTruncated>false</IsTruncated>${items}</ListMultipartUploadsResult>`);
    }
    // CreateMultipartUpload
    if (req.method === "POST" && q.has("uploads")) {
      const id = crypto.randomBytes(16).toString("hex");
      uploads.set(id, { bucket, key, parts: new Map(), initiated: new Date() });
      fs.mkdirSync(path.join(dataDir, "uploads", id), { recursive: true });
      return xml(res, 200, `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    // UploadPart
    if (req.method === "PUT" && q.has("uploadId") && q.has("partNumber")) {
      const u = uploads.get(q.get("uploadId"));
      if (!u) return error(res, 404, "NoSuchUpload", "no such upload");
      const n = Number(q.get("partNumber"));
      const body = await readBody(req);
      const declared = Number(req.headers["content-length"] ?? body.length);
      if (declared !== body.length) return error(res, 400, "IncompleteBody", "content-length mismatch");
      const file = path.join(dataDir, "uploads", q.get("uploadId"), `part-${n}`);
      fs.writeFileSync(file, body);
      const etag = `"${md5(body)}"`;
      u.parts.set(n, { etag, size: body.length, file });
      res.writeHead(200, { ETag: etag });
      return res.end();
    }
    // ListParts
    if (req.method === "GET" && q.has("uploadId")) {
      const u = uploads.get(q.get("uploadId"));
      if (!u) return error(res, 404, "NoSuchUpload", "no such upload");
      const parts = [...u.parts.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([n, p]) => `<Part><PartNumber>${n}</PartNumber><ETag>${p.etag}</ETag><Size>${p.size}</Size></Part>`)
        .join("");
      return xml(res, 200, `<ListPartsResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${q.get("uploadId")}</UploadId><IsTruncated>false</IsTruncated>${parts}</ListPartsResult>`);
    }
    // CompleteMultipartUpload
    if (req.method === "POST" && q.has("uploadId")) {
      const id = q.get("uploadId");
      const u = uploads.get(id);
      if (!u) return error(res, 404, "NoSuchUpload", "no such upload");
      const body = (await readBody(req)).toString("utf8");
      // Parse each <Part>/<CompletedPart> element; the SDK may order ETag/PartNumber either way.
      const requested = [...body.matchAll(/<(?:Completed)?Part>([\s\S]*?)<\/(?:Completed)?Part>/g)]
        .map((m) => ({
          n: Number(/<PartNumber>(\d+)<\/PartNumber>/.exec(m[1])?.[1]),
          etag: (/<ETag>([^<]+)<\/ETag>/.exec(m[1])?.[1] ?? "").replace(/&quot;/g, '"'),
        }))
        .filter((p) => Number.isFinite(p.n));
      if (requested.length === 0) return error(res, 400, "MalformedXML", "no parts");
      const out = fs.createWriteStream(objectPath(bucket, key));
      for (let i = 0; i < requested.length; i++) {
        const r = requested[i];
        const p = u.parts.get(r.n);
        if (!p) return error(res, 400, "InvalidPart", `part ${r.n} missing`);
        if (p.etag.replace(/"/g, "") !== r.etag.replace(/"/g, "")) return error(res, 400, "InvalidPart", `etag mismatch for part ${r.n}`);
        if (i < requested.length - 1 && p.size < 5 * 1024 * 1024) return error(res, 400, "EntityTooSmall", `part ${r.n} too small`);
        // Cloudflare R2 rule: every non-trailing part must have the same length.
        if (i < requested.length - 1 && p.size !== u.parts.get(requested[0].n).size)
          return error(res, 400, "InvalidPart", "All non-trailing parts must have the same length");
      }
      for (const r of requested) out.write(fs.readFileSync(u.parts.get(r.n).file));
      await new Promise((r) => out.end(r));
      fs.rmSync(path.join(dataDir, "uploads", id), { recursive: true, force: true });
      uploads.delete(id);
      return xml(res, 200, `<CompleteMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><ETag>"${id}-${requested.length}"</ETag></CompleteMultipartUploadResult>`);
    }
    // AbortMultipartUpload
    if (req.method === "DELETE" && q.has("uploadId")) {
      const id = q.get("uploadId");
      if (!uploads.has(id)) return error(res, 404, "NoSuchUpload", "no such upload");
      fs.rmSync(path.join(dataDir, "uploads", id), { recursive: true, force: true });
      uploads.delete(id);
      res.writeHead(204);
      return res.end();
    }
    // PutObject (single PUT, presigned; Content-Length must match)
    if (req.method === "PUT" && key && !q.has("uploadId")) {
      const body = await readBody(req);
      const declared = Number(req.headers["content-length"] ?? body.length);
      if (declared !== body.length) return error(res, 400, "IncompleteBody", "content-length mismatch");
      const p = objectPath(bucket, key);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, body);
      res.writeHead(200, { ETag: `"${md5(body)}"` });
      return res.end();
    }
    // DeleteObject
    if (req.method === "DELETE" && key && !q.has("uploadId")) {
      fs.rmSync(objectPath(bucket, key), { force: true });
      res.writeHead(204);
      return res.end();
    }
    // HeadObject / GetObject
    if ((req.method === "HEAD" || req.method === "GET") && key) {
      const p = objectPath(bucket, key);
      if (!fs.existsSync(p)) return error(res, 404, "NoSuchKey", "no such key");
      const size = fs.statSync(p).size;
      const range = req.headers.range;
      if (req.method === "GET" && range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        res.writeHead(206, { "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${size}`, "Accept-Ranges": "bytes" });
        return fs.createReadStream(p, { start, end }).pipe(res);
      }
      res.writeHead(200, { "Content-Length": size, "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes", ETag: `"${md5(Buffer.alloc(0))}"` });
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(p).pipe(res);
    }
    error(res, 400, "NotImplemented", `${req.method} ${req.url}`);
  } catch (e) {
    error(res, 500, "InternalError", String(e.message));
  }
});

server.listen(port, "127.0.0.1", () => console.log(`mock-s3 listening on http://127.0.0.1:${port} data=${dataDir}`));
