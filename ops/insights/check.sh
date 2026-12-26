#!/bin/sh
set -eu
cd "$(dirname "$0")"
db="insights-check-$$"
socket="$(docker volume create)"
cleanup() {
  docker rm -f "$db" >/dev/null
  docker volume rm "$socket" >/dev/null
}
trap cleanup EXIT
docker run --rm -d --name "$db" --network none --tmpfs /var/lib/postgresql/data \
  -v "$socket:/var/run/postgresql" -v "$PWD/init.sql:/docker-entrypoint-initdb.d/init.sql:ro" \
  -e POSTGRES_DB=insights -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine \
  postgres -c listen_addresses= >/dev/null
for i in $(seq 1 30); do
  if docker exec "$db" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -U collector -d insights' >/dev/null; then break; fi
  sleep 1
done
docker exec -u postgres "$db" psql -d insights -v ON_ERROR_STOP=1 -c 'grant temporary on database insights to collector'
docker run --rm --network none -v "$socket:/var/run/postgresql:ro" hayzen-insights-collector node --experimental-strip-types check.mjs
docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  -v "$socket:/var/run/postgresql:ro" hayzen-insights-collector node --experimental-strip-types --input-type=module - <<'JS'
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { server } from "./server.mjs";
import { sql } from "./store.mjs";
try {
  const base = "http://127.0.0.1:8080";
  const report = JSON.stringify({kind:"reach",id:randomUUID(),events:["calendar"]});
  const send = async (body,headers={}) => {
    const result = await fetch(base+"/v1/report",{method:"POST",headers:{"content-type":"application/json",...headers},body});
    await result.body?.cancel();
    return result.status;
  };
  assert.equal(await send(report),204);
  assert.equal(await send(report, {origin:"https://example.org"}),403);
  assert.equal(await send(report, {cookie:"test=1"}),403);
  assert.equal(await send(report, {authorization:"test"}),403);
  assert.equal(await send(report, {"content-encoding":"gzip"}),415);
  assert.equal(await send(report, {"content-type":"text/plain"}),415);
  assert.equal(await send("x".repeat(4097)),413);
  assert.equal(await send('{"unexpected":true}'),400);
  assert.equal((await fetch(base+"/dashboard")).status,404);
  const page = await fetch(base+"/");
  assert.match(page.headers.get("content-security-policy"), /default-src 'none'/);
  assert.doesNotMatch(await page.text(), /calendar|Needs attention/);
  console.log("Passed isolated collector HTTP checks.");
} finally {
  server.close();
  await sql.end();
}
JS
