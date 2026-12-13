#!/usr/bin/env python3
"""Generates docs/openapi.yaml, docs/openapi.json and postman/PropertySphere.postman_collection.json from ONE route table.
backend/tests/openapi.test.js fails if this table drifts from the routes Express actually registers."""
import json, os, re, sys
import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
P = "public"; U = "user"
# (method, path, tag, summary, auth, body DSL ('field' optional, 'field!' required; type after colon), query DSL, notes)
R = [
 ("POST", "/auth/register", "Auth", "Register (owner, broker or prospective tenant only)", P, {"email!": "email", "password!": "string(min 10)", "name!": "string", "role!": "owner|broker|prospective_tenant"}, {}, "Privileged roles are created by an admin."),
 ("POST", "/auth/login", "Auth", "Login; returns access JWT + rotating refresh token", P, {"email!": "email", "password!": "string"}, {}, "Rate limited. Same 401 for unknown email and wrong password."),
 ("POST", "/auth/refresh", "Auth", "Rotate refresh token", P, {"refreshToken!": "string"}, {}, "Reusing a rotated token revokes the whole token family."),
 ("POST", "/auth/logout", "Auth", "Revoke a refresh token", P, {"refreshToken!": "string"}, {}, ""),
 ("POST", "/auth/logout-all", "Auth", "Revoke all sessions and access tokens", U, {}, {}, ""),
 ("GET", "/auth/me", "Auth", "Current user", U, {}, {}, ""),
 ("GET", "/listings", "Search", "Search available listings (published AND vacant AND no active lease)", P, {}, {"q": "string", "city": "string", "minRent": "number", "maxRent": "number", "bedrooms": "integer", "sort": "newest|rent_asc|rent_desc", "page": "integer", "pageSize": "integer(max 100)"}, ""),
 ("GET", "/search/nearby", "Search", "Location-aware search (bounding box in SQL, haversine ranking in FastAPI)", P, {}, {"lat!": "number", "lng!": "number", "radiusKm": "number(max 200)", "maxRent": "number", "bedrooms": "integer"}, "503 if the analytics service is down."),
 ("GET", "/listings/{id}", "Listings", "Public listing detail", P, {}, {}, ""),
 ("POST", "/units/{unitId}/listings", "Listings", "Create a draft listing", "manager", {"title!": "string", "description": "string", "asking_rent": "number", "available_from!": "date"}, {}, ""),
 ("POST", "/listings/{id}/publish", "Listings", "Publish (unit must be vacant)", "manager", {}, {}, ""),
 ("POST", "/listings/{id}/close", "Listings", "Close listing", "manager", {}, {}, ""),
 ("GET", "/listings/{id}/history", "Listings", "Listing status audit history", "manager", {}, {}, ""),
 ("POST", "/properties", "Properties", "Create property", "owner|admin", {"name!": "string", "address_line!": "string", "city!": "string", "latitude": "number", "longitude": "number", "description": "string"}, {}, ""),
 ("GET", "/properties", "Properties", "List properties visible to caller", U, {}, {"page": "integer", "pageSize": "integer"}, ""),
 ("GET", "/properties/{id}", "Properties", "Property detail (404 if no relationship)", U, {}, {}, ""),
 ("PATCH", "/properties/{id}", "Properties", "Update property", "manager", {"name": "string", "address_line": "string", "city": "string"}, {}, ""),
 ("POST", "/properties/{id}/staff", "Properties", "Assign broker / facility manager", "owner|admin", {"user_id!": "uuid", "staff_role!": "broker|facility_manager"}, {}, ""),
 ("POST", "/properties/{id}/units", "Units", "Create unit", "manager", {"unit_number!": "string", "bedrooms!": "integer", "bathrooms!": "number", "area_sqft": "integer", "monthly_rent!": "number"}, {}, ""),
 ("GET", "/properties/{id}/units", "Units", "List units", U, {}, {"page": "integer", "pageSize": "integer"}, ""),
 ("PATCH", "/units/{id}", "Units", "Update unit (occupancy cannot be set manually)", "manager", {"monthly_rent": "number", "status": "vacant|maintenance"}, {}, ""),
 ("POST", "/listings/{id}/inquiries", "Inquiries", "Send inquiry", "tenant", {"message!": "string"}, {}, ""),
 ("GET", "/inquiries", "Inquiries", "List inquiries (own or managed)", U, {}, {"page": "integer", "pageSize": "integer"}, ""),
 ("PATCH", "/inquiries/{id}", "Inquiries", "Update inquiry status", "manager", {"status!": "contacted|closed"}, {}, ""),
 ("POST", "/listings/{id}/visits", "Visits", "Request a site visit (slot cannot be double booked)", "tenant", {"scheduled_at!": "date-time (future)"}, {}, ""),
 ("GET", "/visits", "Visits", "List visits", U, {}, {"page": "integer", "pageSize": "integer"}, ""),
 ("PATCH", "/visits/{id}", "Visits", "Confirm / cancel / complete", U, {"status!": "confirmed|cancelled|completed"}, {}, "Prospects may only cancel."),
 ("POST", "/listings/{id}/applications", "Applications", "Apply (use Idempotency-Key header)", "tenant", {"desired_start!": "date", "term_months!": "integer(1-60)", "monthly_income": "number", "note": "string"}, {}, "409 DUPLICATE_APPLICATION if a live application exists."),
 ("GET", "/applications", "Applications", "List applications", U, {}, {"status": "string", "page": "integer", "pageSize": "integer"}, ""),
 ("POST", "/applications/{id}/withdraw", "Applications", "Withdraw own application", U, {}, {}, ""),
 ("POST", "/applications/{id}/review", "Applications", "Approve (creates DRAFT lease) or reject", "manager", {"decision!": "approve|reject", "monthly_rent": "number", "deposit_amount": "number"}, {}, "Approval never creates a tenancy by itself."),
 ("GET", "/leases", "Leases", "Lease dashboard list", U, {}, {"status": "string", "page": "integer", "pageSize": "integer"}, ""),
 ("GET", "/leases/{id}", "Leases", "Lease detail (tenant or managers only)", U, {}, {}, ""),
 ("POST", "/leases/{id}/occupants", "Leases", "Add occupant", U, {"full_name!": "string", "relationship": "string"}, {}, ""),
 ("POST", "/leases/{id}/send-for-signature", "Leases", "draft -> pending_signature (sandbox envelope, not legally binding)", "manager", {}, {}, ""),
 ("POST", "/leases/{id}/activate", "Leases", "Activate: requires signature + deposit; overlap -> 409 LEASE_OVERLAP", "manager", {}, {}, "Idempotent."),
 ("POST", "/leases/{id}/renew", "Leases", "Create renewal draft starting day after end", "manager", {"term_months!": "integer", "monthly_rent": "number"}, {}, ""),
 ("POST", "/leases/{id}/terminate", "Leases", "Terminate active lease", "manager", {}, {}, ""),
 ("POST", "/leases/{id}/cancel", "Leases", "Cancel draft / pending lease", "manager", {}, {}, ""),
 ("GET", "/leases/{id}/rent-schedule", "Rent", "Rent schedule + totals", U, {}, {}, ""),
 ("GET", "/leases/{id}/deposit", "Deposits", "Deposit status", U, {}, {}, ""),
 ("POST", "/leases/{id}/deposit/settle", "Deposits", "Settle deposit (refund + deductions = held amount)", "manager", {"refund_amount!": "number", "deductions": "array<{reason, amount}>"}, {}, ""),
 ("POST", "/payments/intents", "Payments", "Create sandbox payment intent (Idempotency-Key REQUIRED)", "tenant", {"kind!": "rent|deposit", "lease_id!": "uuid", "rent_schedule_id": "uuid", "amount!": "number"}, {}, ""),
 ("GET", "/payments", "Payments", "List payments", U, {}, {"page": "integer", "pageSize": "integer"}, ""),
 ("POST", "/webhooks/payments", "Webhooks", "Sandbox payment provider webhook (HMAC `X-Sandbox-Signature: t=<ts>,v1=<hex>`)", P, {"id!": "string", "type!": "payment.succeeded|payment.failed", "provider_ref!": "string", "amount!": "number"}, {}, "Idempotent on event id; amount mismatch -> payment flagged `mismatch`."),
 ("POST", "/webhooks/esign", "Webhooks", "Sandbox e-sign webhook (HMAC signed)", P, {"id!": "string", "type!": "envelope.completed", "envelope_id!": "string"}, {}, ""),
 ("POST", "/maintenance", "Maintenance", "Raise request (tenant of an active lease on the unit, or manager)", U, {"unit_id!": "uuid", "title!": "string", "description!": "string", "priority": "low|normal|high|urgent"}, {}, ""),
 ("GET", "/maintenance", "Maintenance", "List requests (scoped)", U, {}, {"status": "string", "page": "integer", "pageSize": "integer"}, ""),
 ("POST", "/maintenance/{id}/assign", "Maintenance", "Assign to facility manager of the property", "manager", {"assignee_id!": "uuid"}, {}, ""),
 ("POST", "/maintenance/{id}/status", "Maintenance", "Move through state machine (open>assigned>in_progress>resolved>closed)", U, {"status!": "in_progress|resolved|closed|cancelled", "cost": "number"}, {}, ""),
 ("POST", "/documents", "Documents", "Upload (JSON base64, 2 MB, pdf/png/jpeg, magic-byte checked)", U, {"kind!": "lease_agreement|id_proof|receipt|maintenance_photo|other", "filename!": "string", "mime_type!": "application/pdf|image/png|image/jpeg", "content_base64!": "string", "lease_id": "uuid", "maintenance_id": "uuid"}, {}, "Exactly one of lease_id / maintenance_id."),
 ("GET", "/documents", "Documents", "List documents the caller may read", U, {}, {"lease_id": "uuid", "maintenance_id": "uuid"}, ""),
 ("GET", "/documents/{id}/download", "Documents", "Download (404 when not permitted)", U, {}, {}, ""),
 ("GET", "/analytics/properties/{id}", "Analytics", "Occupancy, arrears, NOI, valuation indicator (computed by FastAPI)", "manager", {}, {"capRate": "number(0.01-0.25)"}, ""),
 ("POST", "/admin/users", "Admin", "Create any-role user", "admin", {"email!": "email", "password!": "string", "name!": "string", "role!": "string"}, {}, ""),
 ("GET", "/admin/users", "Admin", "List users", "admin", {}, {"page": "integer", "pageSize": "integer"}, ""),
 ("POST", "/admin/jobs/{name}", "Admin", "Run job: mark-overdue | expire-leases | dispatch-notifications", "admin", {}, {}, ""),
 ("GET", "/admin/failed-jobs", "Admin", "Failed background jobs", "admin", {}, {}, ""),
 ("POST", "/admin/failed-jobs/{id}/retry", "Admin", "Controlled recovery of a failed job", "admin", {}, {}, ""),
 ("GET", "/admin/audit", "Admin", "Audit log", "admin", {}, {"entity": "string", "entityId": "string"}, ""),
]
OPS = [("GET", "/health", "Ops", "Liveness"), ("GET", "/ready", "Ops", "Readiness (database reachable)"), ("GET", "/metrics", "Ops", "Prometheus metrics")]

def schema_for(dsl):
    props, req = {}, []
    for k, v in dsl.items():
        name = k.rstrip("!")
        if k.endswith("!"): req.append(name)
        s = {}
        if "|" in v: s = {"type": "string", "enum": v.split("|")}
        elif v.startswith("array"): s = {"type": "array", "items": {"type": "object"}}
        elif v.startswith("integer"): s = {"type": "integer"}
        elif v.startswith("number"): s = {"type": "number"}
        elif v.startswith("date-time"): s = {"type": "string", "format": "date-time"}
        elif v.startswith("date"): s = {"type": "string", "format": "date"}
        elif v.startswith("uuid"): s = {"type": "string", "format": "uuid"}
        elif v.startswith("email"): s = {"type": "string", "format": "email"}
        else: s = {"type": "string"}
        if "(" in v: s["description"] = v[v.index("(") + 1:-1]
        props[name] = s
    out = {"type": "object", "properties": props, "additionalProperties": False}
    if req: out["required"] = req
    return out

def sample(dsl):
    out = {}
    for k, v in dsl.items():
        n = k.rstrip("!")
        out[n] = ("2026-02-01" if v.startswith("date") and "time" not in v else "2026-12-31T10:00:00Z" if v.startswith("date-time") else
                  v.split("|")[0] if "|" in v else 1 if v.startswith(("integer", "number")) else "00000000-0000-4000-8000-000000000000" if v.startswith("uuid")
                  else "user@example.test" if v.startswith("email") else [] if v.startswith("array") else "string")
    return out

paths = {}
for m, p, tag, summary, auth, body, query, notes in R:
    op = {"tags": [tag], "summary": summary, "operationId": re.sub(r"[^a-zA-Z0-9]+", "_", f"{m.lower()}{p}").strip("_"), "responses": {}}
    if notes: op["description"] = notes
    params = [{"name": n, "in": "path", "required": True, "schema": {"type": "string"}} for n in re.findall(r"{(\w+)}", p)]
    for q, t in query.items():
        s = schema_for({q: t})["properties"][q.rstrip("!")]
        params.append({"name": q.rstrip("!"), "in": "query", "required": q.endswith("!"), "schema": s})
    if p in ("/payments/intents",): params.append({"name": "Idempotency-Key", "in": "header", "required": True, "schema": {"type": "string", "minLength": 8, "maxLength": 100}})
    if p == "/listings/{id}/applications": params.append({"name": "Idempotency-Key", "in": "header", "required": False, "schema": {"type": "string"}})
    if params: op["parameters"] = params
    if body: op["requestBody"] = {"required": True, "content": {"application/json": {"schema": schema_for(body), "example": sample(body)}}}
    r = {"200" if m != "POST" or "login" in p or "refresh" in p else "201": {"description": "Success", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Envelope"}}}}}
    if p in ("/auth/logout", "/auth/logout-all", "/properties/{id}/staff"): r = {"204": {"description": "No content"}}
    if p.startswith("/webhooks") or p in ("/listings/{id}/publish", "/listings/{id}/close", "/leases/{id}/activate", "/leases/{id}/renew") or "/review" in p or "/assign" in p or "/status" in p or "/jobs/" in p or "/send-for" in p or "/terminate" in p or "/cancel" in p or "/settle" in p or "/withdraw" in p or "/retry" in p:
        r = {"200": r.get("201", r.get("200"))} if p != "/leases/{id}/renew" else {"201": r["201"]}
    r["400"] = {"$ref": "#/components/responses/Error"}
    if auth != P: r["401"] = {"$ref": "#/components/responses/Error"}; r["403"] = {"$ref": "#/components/responses/Error"}
    r["404"] = {"$ref": "#/components/responses/Error"}
    if body or any(x.endswith("!") for x in query): r["422"] = {"$ref": "#/components/responses/Error"}
    if m == "POST": r["409"] = {"$ref": "#/components/responses/Error"}
    op["responses"] = r
    if auth != P: op["security"] = [{"bearerAuth": []}]
    else: op["security"] = []
    if auth not in (P, U): op["x-roles"] = auth
    paths.setdefault(p, {})[m.lower()] = op
for m, p, tag, summary in OPS:
    paths.setdefault(p, {})[m.lower()] = {"tags": [tag], "summary": summary, "servers": [{"url": "/"}], "security": [], "responses": {"200": {"description": "OK"}}, "operationId": p.strip("/")}

spec = {
 "openapi": "3.0.3",
 "info": {"title": "PropertySphere API", "version": "1.0.0", "description": "Property listings, rental lifecycle & facility management. All business rules are enforced server-side.\n\n**Conventions** — base path `/api/v1`; success `{data, meta?}`; errors `{error:{code,message,details?,requestId}}`; pagination `page`/`pageSize` (max 100); every response carries `X-Request-Id`.\n\n**Sandbox** — payments and e-signatures are MOCK sandbox integrations; nothing is legally binding and no money moves."},
 "servers": [{"url": "http://localhost:4000/api/v1", "description": "local"}],
 "tags": sorted({({"x": 0} and t[2]) for t in R}, key=str) and [{"name": n} for n in dict.fromkeys(t[2] for t in R)],
 "paths": paths,
 "components": {
  "securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}},
  "schemas": {"Envelope": {"type": "object", "properties": {"data": {}, "meta": {"type": "object", "properties": {"page": {"type": "integer"}, "pageSize": {"type": "integer"}, "total": {"type": "integer"}, "totalPages": {"type": "integer"}}}}},
              "Error": {"type": "object", "properties": {"error": {"type": "object", "properties": {"code": {"type": "string", "example": "VALIDATION_ERROR"}, "message": {"type": "string"}, "details": {"type": "array", "items": {"type": "object", "properties": {"field": {"type": "string"}, "message": {"type": "string"}}}}, "requestId": {"type": "string"}}}}}},
  "responses": {"Error": {"description": "Error envelope", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}}},
 },
}
os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)
with open(os.path.join(ROOT, "docs", "openapi.yaml"), "w") as f: yaml.safe_dump(spec, f, sort_keys=False, width=120)
with open(os.path.join(ROOT, "docs", "openapi.json"), "w") as f: json.dump(spec, f, indent=1)

# ---- Postman collection (v2.1) ----
items = {}
for m, p, tag, summary, auth, body, query, notes in R:
    url_path = [s if not s.startswith("{") else ":" + s[1:-1] for s in p.strip("/").split("/")]
    hdr = [{"key": "Content-Type", "value": "application/json"}]
    if auth != P: hdr.append({"key": "Authorization", "value": "Bearer {{accessToken}}"})
    if p == "/payments/intents": hdr.append({"key": "Idempotency-Key", "value": "{{$guid}}"})
    if p == "/listings/{id}/applications": hdr.append({"key": "Idempotency-Key", "value": "{{$guid}}"})
    req = {"method": m, "header": hdr, "url": {"raw": "{{baseUrl}}/" + "/".join(url_path), "host": ["{{baseUrl}}"], "path": url_path,
           "variable": [{"key": n, "value": "{{" + n + "}}"} for n in re.findall(r"{(\w+)}", p)],
           "query": [{"key": q.rstrip("!"), "value": "", "disabled": not q.endswith("!")} for q in query]}, "description": summary + ("\n\n" + notes if notes else "")}
    if body: req["body"] = {"mode": "raw", "raw": json.dumps(sample(body), indent=2), "options": {"raw": {"language": "json"}}}
    item = {"name": f"{m} {p} — {summary[:60]}", "request": req}
    tests = []
    if p == "/auth/login":
        tests = ["const j = pm.response.json();", "pm.test('login ok', () => pm.response.to.have.status(200));", "pm.collectionVariables.set('accessToken', j.data.accessToken);", "pm.collectionVariables.set('refreshToken', j.data.refreshToken);"]
        item["request"]["body"]["raw"] = json.dumps({"email": "{{email}}", "password": "{{password}}"}, indent=2)
    else:
        tests = ["pm.test('status is not 5xx', () => pm.expect(pm.response.code).to.be.below(500));", "pm.test('has request id', () => pm.expect(pm.response.headers.has('X-Request-Id')).to.be.true);"]
    item["event"] = [{"listen": "test", "script": {"type": "text/javascript", "exec": tests}}]
    items.setdefault(tag, []).append(item)
coll = {"info": {"name": "PropertySphere API", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", "description": "Generated from docs/tools/gen_api_docs.py. Run 'Auth > POST /auth/login' first; it stores {{accessToken}}. Seed users: see README."},
        "variable": [{"key": "baseUrl", "value": "http://localhost:4000/api/v1"}, {"key": "email", "value": "broker@example.test"}, {"key": "password", "value": "Password#12345"}, {"key": "accessToken", "value": ""}, {"key": "refreshToken", "value": ""}]
                    + [{"key": k, "value": ""} for k in ("id", "unitId", "name")],
        "item": [{"name": t, "item": v} for t, v in items.items()]}
with open(os.path.join(ROOT, "postman", "PropertySphere.postman_collection.json"), "w") as f: json.dump(coll, f, indent=1)
print(f"documented {len(R)} API operations + {len(OPS)} ops endpoints")
