#!/usr/bin/env bash
# End-to-end check of medusa-plugin-elasticsearch against this running Medusa app.
#
# Prereqs: Elasticsearch on $ES (default http://localhost:9200), `npx medusa develop`
# running on $MEDUSA (default http://localhost:9000), admin user admin@e2e.local.
# Usage: e2e/elasticsearch-plugin.sh [--skip-recreate]
set -uo pipefail

MEDUSA=${MEDUSA:-http://localhost:9000}
ES=${ES:-http://localhost:9200}
ADMIN_EMAIL=${ADMIN_EMAIL:-admin@e2e.local}
ADMIN_PASSWORD=${ADMIN_PASSWORD:-supersecret}
DATABASE_URL=${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/medusa_e2e}

pass=0 fail=0
ok() { echo "  PASS $1"; pass=$((pass + 1)); }
ko() { echo "  FAIL $1"; fail=$((fail + 1)); }
check() { if [ "$2" = "$3" ]; then ok "$1"; else ko "$1 (expected '$3', got '$2')"; fi; }

# wait_for <description> <expected> <command...>: poll until command prints expected
wait_for() {
  local desc=$1 expected=$2; shift 2
  local got=""
  for _ in $(seq 1 30); do
    got=$("$@" 2>/dev/null)
    [ "$got" = "$expected" ] && { ok "$desc"; return; }
    sleep 1
  done
  ko "$desc (expected '$expected', got '$got')"
}

TOKEN=$(curl -sf -X POST "$MEDUSA/auth/user/emailpass" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}" | jq -r .token)
[ -n "$TOKEN" ] && [ "$TOKEN" != null ] || { echo "admin login failed"; exit 1; }
AUTH=(-H "Authorization: Bearer $TOKEN")
PK=$(psql "$DATABASE_URL" -tAc "select token from api_key where type='publishable' and revoked_at is null order by (title = 'E2E Default Key') desc, created_at limit 1")
PUBLISHED=$(psql "$DATABASE_URL" -tAc "select count(*) from product where status='published' and deleted_at is null")

admin() { curl -s "${AUTH[@]}" -H 'Content-Type: application/json' "$@"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
store_search() { # <key> <path> <json>
  curl -s -X POST "$MEDUSA/store/$2/search" -H "x-publishable-api-key: $1" \
    -H 'Content-Type: application/json' -d "$3"
}
store_status() {
  status -X POST "$MEDUSA/store/$2/search" -H "x-publishable-api-key: $1" \
    -H 'Content-Type: application/json' -d "$3"
}
es_count() { curl -s "$ES/$1/_count" | jq -r .count; }
total() { jq -r '.hits.total.value'; }

echo "== Admin sync"
check "sync with empty body (as the admin page sends it)" \
  "$(status -X POST "${AUTH[@]}" "$MEDUSA/admin/elasticsearch/sync")" 200
check "sync with {}" "$(status -X POST "${AUTH[@]}" -H 'Content-Type: application/json' -d '{}' "$MEDUSA/admin/elasticsearch/sync")" 200
check "sync rejects bad body" "$(status -X POST "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"recreate":"yes"}' "$MEDUSA/admin/elasticsearch/sync")" 400
check "sync requires admin auth" "$(status -X POST "$MEDUSA/admin/elasticsearch/sync")" 401

if [ "${1:-}" != "--skip-recreate" ]; then
  check "sync with recreate" "$(status -X POST "${AUTH[@]}" -H 'Content-Type: application/json' -d '{"recreate":true}' "$MEDUSA/admin/elasticsearch/sync")" 200
fi
wait_for "products index has all $PUBLISHED published products" "$PUBLISHED" es_count products
check "sales_channel_ids mapped as keyword" \
  "$(curl -s "$ES/products/_mapping" | jq -r '.products.mappings.properties.sales_channel_ids.type')" keyword
check "id mapped as keyword" "$(curl -s "$ES/products/_mapping" | jq -r '.products.mappings.properties.id.type')" keyword

echo "== Store product search"
check "requires publishable key" "$(status -X POST "$MEDUSA/store/products/search" -H 'Content-Type: application/json' -d '{"q":"x"}')" 400
check "empty q returns all published" "$(store_search "$PK" products '{"limit":1}' | total)" "$PUBLISHED"
HOODIES=$(store_search "$PK" products '{"q":"hoodie"}' | total)
[ "${HOODIES:-0}" -gt 0 ] 2>/dev/null && ok "q=hoodie finds $HOODIES products" || ko "q=hoodie finds products (got '$HOODIES')"
HANDLE=$(store_search "$PK" products '{"limit":1}' | jq -r '.hits.hits[0]._source.handle')
check "filter term on handle" \
  "$(store_search "$PK" products "{\"filter\":{\"term\":{\"handle\":\"$HANDLE\"}}}" | total)" 1
check "q + filter together" \
  "$(store_search "$PK" products "{\"q\":\"zzznomatch\",\"filter\":{\"term\":{\"handle\":\"$HANDLE\"}}}" | total)" 0
check "bool filter allowed" "$(store_status "$PK" products '{"filter":{"bool":{"must_not":[{"term":{"handle":"x"}}]}}}')" 200
check "script filter rejected" "$(store_status "$PK" products '{"filter":{"script":{"script":"1"}}}')" 400
check "wildcard filter rejected" "$(store_status "$PK" products '{"filter":{"wildcard":{"title":"*"}}}')" 400
check "terms lookup rejected" "$(store_status "$PK" products '{"filter":{"terms":{"id":{"index":"products","id":"1","path":"id"}}}}')" 400
check "limit > 100 rejected" "$(store_status "$PK" products '{"limit":101}')" 400
check "offset+limit > 10000 rejected" "$(store_status "$PK" products '{"offset":9990,"limit":20}')" 400

echo "== Sales channel scoping + live sync"
SC_B=$(admin -X POST "$MEDUSA/admin/sales-channels" -d '{"name":"E2E Channel B"}' | jq -r .sales_channel.id)
KEY=$(admin -X POST "$MEDUSA/admin/api-keys" -d '{"title":"E2E key B","type":"publishable"}')
KEY_B_ID=$(jq -r .api_key.id <<<"$KEY"); PK_B=$(jq -r .api_key.token <<<"$KEY")
admin -X POST "$MEDUSA/admin/api-keys/$KEY_B_ID/sales-channels" -d "{\"add\":[\"$SC_B\"]}" >/dev/null
PRODUCT_ID=$(admin -X POST "$MEDUSA/admin/products" -d "{
  \"title\":\"E2E Zebracorn\",\"status\":\"published\",\"sales_channels\":[{\"id\":\"$SC_B\"}],
  \"options\":[{\"title\":\"Size\",\"values\":[\"One\"]}],
  \"variants\":[{\"title\":\"One\",\"options\":{\"Size\":\"One\"},\"prices\":[{\"amount\":10,\"currency_code\":\"usd\"}]}]
}" | jq -r .product.id)
[ "$PRODUCT_ID" != null ] && ok "created product $PRODUCT_ID in channel B" || ko "create product"
wait_for "channel B key finds new product" 1 bash -c "$(declare -f store_search total); MEDUSA=$MEDUSA store_search $PK_B products '{\"q\":\"Zebracorn\"}' | total"
check "default key does not see channel B product" "$(store_search "$PK" products '{"q":"Zebracorn"}' | total)" 0
check "channel B key sees only channel B products" "$(store_search "$PK_B" products '{}' | total)" 1

admin -X POST "$MEDUSA/admin/products/$PRODUCT_ID" -d '{"title":"E2E Yakicorn"}' >/dev/null
wait_for "update is reindexed" 1 bash -c "$(declare -f store_search total); MEDUSA=$MEDUSA store_search $PK_B products '{\"q\":\"Yakicorn\"}' | total"
admin -X POST "$MEDUSA/admin/products/$PRODUCT_ID" -d '{"status":"draft"}' >/dev/null
wait_for "unpublished product is removed" 0 bash -c "$(declare -f store_search total); MEDUSA=$MEDUSA store_search $PK_B products '{\"q\":\"Yakicorn\"}' | total"
admin -X DELETE "$MEDUSA/admin/products/$PRODUCT_ID" >/dev/null

echo "== Categories"
CAT_ID=$(admin -X POST "$MEDUSA/admin/product-categories" -d '{"name":"E2E Gizmotron","is_active":true,"is_internal":false}' | jq -r .product_category.id)
wait_for "new category is searchable" 1 bash -c "$(declare -f store_search total); MEDUSA=$MEDUSA store_search $PK categories '{\"q\":\"Gizmotron\"}' | total"
admin -X DELETE "$MEDUSA/admin/product-categories/$CAT_ID" >/dev/null
wait_for "deleted category is removed" 0 bash -c "$(declare -f store_search total); MEDUSA=$MEDUSA store_search $PK categories '{\"q\":\"Gizmotron\"}' | total"

# cleanup
admin -X POST "$MEDUSA/admin/api-keys/$KEY_B_ID/revoke" >/dev/null
admin -X DELETE "$MEDUSA/admin/api-keys/$KEY_B_ID" >/dev/null
admin -X DELETE "$MEDUSA/admin/sales-channels/$SC_B" >/dev/null

echo
echo "passed: $pass  failed: $fail"
[ "$fail" -eq 0 ]
