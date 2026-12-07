#!/usr/bin/env bash
# End-to-end check of the Elasticsearch Search Module provider.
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
wait_for() {
  local desc=$1 expected=$2; shift 2
  local got=""
  for _ in $(seq 1 60); do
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
PRODUCTS=$(psql "$DATABASE_URL" -tAc "select count(*) from product where deleted_at is null")

admin() { curl -s "${AUTH[@]}" -H 'Content-Type: application/json' "$@"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
store_search() {
  curl -s -X POST "$MEDUSA/store/search" -H "x-publishable-api-key: $1" \
    -H 'Content-Type: application/json' -d "$2"
}
store_status() {
  status -X POST "$MEDUSA/store/search" -H "x-publishable-api-key: $1" \
    -H 'Content-Type: application/json' -d "$2"
}
total() { jq -r '.results[0].metadata.count // (.results[0].hits | length)'; }
product_index() {
  psql "$DATABASE_URL" -tAc "select v.physical_name from search_index i join search_index_version v on v.search_index_id=i.id and v.version=i.active_version where i.name='product' and i.deleted_at is null"
}
es_product_count() { curl -s "$ES/$(product_index)/_count" | jq -r .count; }
# Reindexing swaps in a new physical index, so checks resolve the active one each time.
export DATABASE_URL ES
export -f product_index

echo "== Admin search indexes"
INDEXES=$(admin "$MEDUSA/admin/search-indexes")
check "lists product index with Elasticsearch provider" \
  "$(jq -r '.search_indexes[] | select(.name == "product") | .provider' <<<"$INDEXES")" search-elasticsearch
check "lists product_category index with Elasticsearch provider" \
  "$(jq -r '.search_indexes[] | select(.name == "product_category") | .provider' <<<"$INDEXES")" search-elasticsearch
check "reindex requires admin auth" \
  "$(status -X POST "$MEDUSA/admin/search-indexes/product/reindex")" 401
OLD_INDEX=$(product_index)
check "product reindex succeeds" \
  "$(status -X POST "${AUTH[@]}" -H 'Content-Type: application/json' -d '{}' "$MEDUSA/admin/search-indexes/product/reindex")" 202
wait_for "reindex swaps in a new index version" 1 bash -c "[ \"\$(product_index)\" != '$OLD_INDEX' ] && echo 1 || echo 0"
wait_for "product index has all $PRODUCTS database products" "$PRODUCTS" es_product_count
PRODUCT_INDEX=$(product_index)
check "sales_channel_ids mapped as keyword" \
  "$(curl -s "$ES/$PRODUCT_INDEX/_mapping" | jq -r --arg index "$PRODUCT_INDEX" '.[$index].mappings.properties.sales_channel_ids.type')" keyword
check "mapping declares Medusa search index" \
  "$(curl -s "$ES/$PRODUCT_INDEX/_mapping" | jq -r --arg index "$PRODUCT_INDEX" '.[$index].mappings._meta.medusa_search')" true

echo "== Store product search"
check "requires publishable key" \
  "$(status -X POST "$MEDUSA/store/search" -H 'Content-Type: application/json' -d '{"entity":"product"}')" 400
check "empty filters returns published products" \
  "$(store_search "$PK" '{"entity":"product","pagination":{"take":100}}' | total)" "$PUBLISHED"
HOODIES=$(store_search "$PK" '{"entity":"product","filters":{"q":"hoodie"},"pagination":{"take":100}}' | total)
[ "${HOODIES:-0}" -gt 0 ] 2>/dev/null && ok "q=hoodie finds $HOODIES products" || ko "q=hoodie finds products (got '$HOODIES')"
HANDLE=$(store_search "$PK" '{"entity":"product","pagination":{"take":1}}' | jq -r '.results[0].hits[0].document.handle')
check "filter on handle" \
  "$(store_search "$PK" "{\"entity\":\"product\",\"filters\":{\"handle\":\"$HANDLE\"}}" | total)" 1
check "q and field filter combine" \
  "$(store_search "$PK" "{\"entity\":\"product\",\"filters\":{\"q\":\"zzznomatch\",\"handle\":\"$HANDLE\"}}" | total)" 0
check '$in filter works' \
  "$(store_search "$PK" '{"entity":"product","filters":{"handle":{"$in":["classic-hoodie","cotton-tee"]}}}' | total)" 2
check '$prefix filter works' \
  "$(store_search "$PK" '{"entity":"product","filters":{"handle":{"$prefix":"classic-"}}}' | total)" 1
FACET=$(store_search "$PK" '{"entity":"product","pagination":{"take":100},"search_options":{"facets":["categories.name"]}}' | jq -r '[.results[0].facets["categories.name"].values[].count] | add')
[ "${FACET:-0}" -gt 0 ] 2>/dev/null && ok "category facet returns counts" || ko "category facet returns counts (got '$FACET')"
SORTED=$(store_search "$PK" '{"entity":"product","pagination":{"take":100,"order":{"title":"ASC"}}}' | jq -r '[.results[0].hits[].document.title] == ([.results[0].hits[].document.title] | sort)')
check "sort by title ascending" "$SORTED" true
HIGHLIGHT=$(store_search "$PK" '{"entity":"product","filters":{"q":"hoodie"},"search_options":{"highlight":{"fields":["title"]}}}' | jq -r '[.results[0].hits[].highlights.title[]?] | any(test("<em>.*</em>"))')
check "highlight returns em tags" "$HIGHLIGHT" true
check "unknown field filter is rejected" \
  "$(store_status "$PK" '{"entity":"product","filters":{"field_that_does_not_exist":"x"}}')" 400
check "unexposed entity returns 404" \
  "$(store_status "$PK" '{"entity":"not_exposed"}')" 404

echo "== Draft visibility and sales channel scoping"
SC_B=$(admin -X POST "$MEDUSA/admin/sales-channels" -d '{"name":"E2E Channel B"}' | jq -r .sales_channel.id)
KEY=$(admin -X POST "$MEDUSA/admin/api-keys" -d '{"title":"E2E key B","type":"publishable"}')
KEY_B_ID=$(jq -r .api_key.id <<<"$KEY"); PK_B=$(jq -r .api_key.token <<<"$KEY")
admin -X POST "$MEDUSA/admin/api-keys/$KEY_B_ID/sales-channels" -d "{\"add\":[\"$SC_B\"]}" >/dev/null
PRODUCT_ID=$(admin -X POST "$MEDUSA/admin/products" -d "{
  \"title\":\"E2E Zebracorn\",\"status\":\"published\",\"sales_channels\":[{\"id\":\"$SC_B\"}],
  \"options\":[{\"title\":\"Size\",\"values\":[\"One\"]}],
  \"variants\":[{\"title\":\"One\",\"options\":{\"Size\":\"One\"},\"prices\":[{\"amount\":10,\"currency_code\":\"usd\"}]}]
}" | jq -r .product.id)
[ "$PRODUCT_ID" != null ] && ok "created product $PRODUCT_ID in channel B" || ko "create channel B product"
wait_for "channel B key finds its product" 1 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK_B' -H 'Content-Type: application/json' -d '{\"entity\":\"product\",\"filters\":{\"q\":\"Zebracorn\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"
check "default key does not see channel B product" \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"Zebracorn"}}' | total)" 0
check "channel B key sees only its product" \
  "$(store_search "$PK_B" '{"entity":"product","pagination":{"take":100}}' | total)" 1

DRAFT_ID=$(admin -X POST "$MEDUSA/admin/products" -d "{
  \"title\":\"E2E Draft Comet\",\"status\":\"draft\",\"sales_channels\":[{\"id\":\"$SC_B\"}],
  \"options\":[{\"title\":\"Size\",\"values\":[\"One\"]}],
  \"variants\":[{\"title\":\"One\",\"options\":{\"Size\":\"One\"},\"prices\":[{\"amount\":10,\"currency_code\":\"usd\"}]}]
}" | jq -r .product.id)
wait_for "draft product is indexed in Elasticsearch" 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$DRAFT_ID\" | jq -r 'if .found then 1 else 0 end'"
check "draft is hidden from store search" \
  "$(store_search "$PK_B" "{\"entity\":\"product\",\"filters\":{\"id\":\"$DRAFT_ID\"}}" | total)" 0

admin -X POST "$MEDUSA/admin/products/$PRODUCT_ID" -d '{"title":"E2E Yakicorn","material":"e2e-unobtainium"}' >/dev/null
wait_for "product update is reindexed" 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$PRODUCT_ID\" | jq -r '._source.title == \"E2E Yakicorn\"' | sed 's/true/1/;s/false/0/'"
check "extra graph field is indexed and filterable" \
  "$(store_search "$PK_B" '{"entity":"product","filters":{"material":"e2e-unobtainium"}}' | total)" 1
admin -X DELETE "$MEDUSA/admin/products/$PRODUCT_ID" >/dev/null
wait_for "deleted product is removed from Elasticsearch" 0 bash -c "curl -s \"$ES/\$(product_index)/_doc/$PRODUCT_ID\" | jq -r 'if .found then 1 else 0 end'"

echo "== Category sync"
CAT_ID=$(admin -X POST "$MEDUSA/admin/product-categories" -d '{"name":"E2E Gizmotron","is_active":true,"is_internal":false}' | jq -r .product_category.id)
wait_for "new category is searchable" 1 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_category\",\"filters\":{\"q\":\"Gizmotron\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"
admin -X DELETE "$MEDUSA/admin/product-categories/$CAT_ID" >/dev/null
wait_for "deleted category disappears from search" 0 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_category\",\"filters\":{\"q\":\"Gizmotron\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"

# cleanup
admin -X DELETE "$MEDUSA/admin/products/$DRAFT_ID" >/dev/null
admin -X POST "$MEDUSA/admin/api-keys/$KEY_B_ID/revoke" >/dev/null
admin -X DELETE "$MEDUSA/admin/api-keys/$KEY_B_ID" >/dev/null
admin -X DELETE "$MEDUSA/admin/sales-channels/$SC_B" >/dev/null

echo
echo "passed: $pass  failed: $fail"
[ "$fail" -eq 0 ]
