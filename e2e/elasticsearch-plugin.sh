#!/usr/bin/env bash
# End-to-end check of the Elasticsearch Search Module provider.
set -uo pipefail

MEDUSA=${MEDUSA:-http://localhost:9000}
ES=${ES:-http://localhost:9200}
SEARCH_ENGINE=${SEARCH_ENGINE:-elasticsearch}
PROVIDER="search-$SEARCH_ENGINE"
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
check "lists product index with search provider" \
  "$(jq -r '.search_indexes[] | select(.name == "product") | .provider' <<<"$INDEXES")" "$PROVIDER"
check "lists product_category index with search provider" \
  "$(jq -r '.search_indexes[] | select(.name == "product_category") | .provider' <<<"$INDEXES")" "$PROVIDER"
check "lists product_collection index with Postgres provider" \
  "$(jq -r '.search_indexes[] | select(.name == "product_collection") | .provider' <<<"$INDEXES")" search-postgres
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
APPAREL_FACET=$(store_search "$PK" '{"entity":"product","pagination":{"take":0},"search_options":{"facets":["categories.name"]}}' | jq -r '.results[0].facets["categories.name"].values[] | select(.value == "Apparel") | .count')
check "filter by a category facet value matches its count" \
  "$(store_search "$PK" '{"entity":"product","filters":{"categories.name":"Apparel"}}' | total)" "$APPAREL_FACET"
SORTED=$(store_search "$PK" '{"entity":"product","pagination":{"take":100,"order":{"title":"ASC"}}}' | jq -r '[.results[0].hits[].document.title] == ([.results[0].hits[].document.title] | sort)')
check "sort by title ascending" "$SORTED" true
HIGHLIGHT=$(store_search "$PK" '{"entity":"product","filters":{"q":"hoodie"},"search_options":{"highlight":{"fields":["title"]}}}' | jq -r '[.results[0].hits[].highlights.title[]?] | any(test("<mark>.*</mark>"))')
check "highlight returns mark tags" "$HIGHLIGHT" true
check "unknown field filter is rejected" \
  "$(store_status "$PK" '{"entity":"product","filters":{"field_that_does_not_exist":"x"}}')" 400
check "unexposed entity returns 404" \
  "$(store_status "$PK" '{"entity":"not_exposed"}')" 404

echo "== Store query features"
check '$or handles return two products' \
  "$(store_search "$PK" '{"entity":"product","filters":{"$or":[{"handle":"classic-hoodie"},{"handle":"everyday-hoodie"}]}}' | total)" 2
check '$not excludes a product' \
  "$(store_search "$PK" '{"entity":"product","filters":{"$not":{"handle":"classic-hoodie"}},"pagination":{"take":100}}' | jq -r '[.results[0].hits[].document.handle] | any(. == "classic-hoodie")')" false
check '$exists finds products with indexed weight' \
  "$(store_search "$PK" '{"entity":"product","filters":{"weight":{"$exists":true}},"pagination":{"take":100}}' | total)" "$PUBLISHED"
check '$like matches product handles' \
  "$(store_search "$PK" '{"entity":"product","filters":{"handle":{"$like":"%hoodie%"}},"pagination":{"take":100}}' | total)" 4
check 'weight range filter selects six products' \
  "$(store_search "$PK" '{"entity":"product","filters":{"weight":{"$gte":100,"$lt":700}},"pagination":{"take":100}}' | total)" 6
check 'sort by weight descending' \
  "$(store_search "$PK" '{"entity":"product","pagination":{"take":100,"order":{"weight":"DESC"}}}' | jq -r '[.results[0].hits[].document.weight] == ([.results[0].hits[].document.weight] | sort | reverse)')" true
RANGE_FACET=$(store_search "$PK" '{"entity":"product","pagination":{"take":100},"search_options":{"facets":[{"field":"weight","type":"range","ranges":[{"key":"light","from":100,"to":700},{"key":"heavy","from":700,"to":1300}]}]}}' | jq -r '[.results[0].facets.weight.ranges[].count] | add')
check 'weight range facet accounts for all products' "$RANGE_FACET" "$PUBLISHED"
check 'light weight range facet count' "$(store_search "$PK" '{"entity":"product","search_options":{"facets":[{"field":"weight","type":"range","ranges":[{"key":"light","from":100,"to":700},{"key":"heavy","from":700,"to":1300}]}]}}' | jq -r '.results[0].facets.weight.ranges[0].count')" 6
check 'heavy weight range facet count' "$(store_search "$PK" '{"entity":"product","search_options":{"facets":[{"field":"weight","type":"range","ranges":[{"key":"light","from":100,"to":700},{"key":"heavy","from":700,"to":1300}]}]}}' | jq -r '.results[0].facets.weight.ranges[1].count')" 6
STATS=$(store_search "$PK" '{"entity":"product","search_options":{"facets":[{"field":"weight","type":"stats"}]}}')
check 'weight stats facet minimum' "$(jq -r '.results[0].facets.weight.min' <<<"$STATS")" 100
check 'weight stats facet maximum' "$(jq -r '.results[0].facets.weight.max' <<<"$STATS")" 1200
check 'weight stats facet count' "$(jq -r '.results[0].facets.weight.count' <<<"$STATS")" "$PUBLISHED"
check 'every published product has an indexed USD minimum price' \
  "$(store_search "$PK" '{"entity":"product","filters":{"min_price_usd":{"$exists":true}},"pagination":{"take":100}}' | total)" "$PUBLISHED"
PRICE_ORDERED=$(store_search "$PK" '{"entity":"product","pagination":{"take":100,"order":{"min_price_usd":"ASC"}}}' | jq -r '[.results[0].hits[].document.min_price_usd] == ([.results[0].hits[].document.min_price_usd] | sort)')
check 'sort by minimum USD price ascending' "$PRICE_ORDERED" true
# Seed weights 100..1200 produce base prices 10..120. The first product's
# minimum is discounted from 10 to 5; prices from 10 (inclusive) to 70 contain
# the other five products with bases 20 through 60.
check 'USD price range selects five products' \
  "$(store_search "$PK" '{"entity":"product","filters":{"min_price_usd":{"$gte":10,"$lt":70}},"pagination":{"take":100}}' | total)" 5
PRICE_STATS=$(store_search "$PK" '{"entity":"product","search_options":{"facets":[{"field":"min_price_usd","type":"stats"}]}}')
check 'USD price stats minimum is the sale price' "$(jq -r '.results[0].facets.min_price_usd.min' <<<"$PRICE_STATS")" 5
check 'USD price stats maximum is the highest base price' "$(jq -r '.results[0].facets.min_price_usd.max' <<<"$PRICE_STATS")" 120
check 'non-sale product max USD price is ten above its minimum' \
  "$(store_search "$PK" '{"entity":"product","filters":{"handle":"everyday-hoodie"}}' | jq -r '.results[0].hits[0].document | .max_price_usd - .min_price_usd')" 10
ON_SALE=$(store_search "$PK" '{"entity":"product","filters":{"on_sale_usd":true},"pagination":{"take":100}}')
check 'on-sale USD filter returns one product' "$(jq -r '.results[0].metadata.count' <<<"$ON_SALE")" 1
check 'sale product original USD price is its base price' \
  "$(jq -r '.results[0].hits[0].document.original_price_usd' <<<"$ON_SALE")" 10
TYPE_FACET=$(store_search "$PK" '{"entity":"product","pagination":{"take":100},"search_options":{"facets":["type.value"]}}' | jq -r '[.results[0].facets["type.value"].values[].count] | add')
check 'type value facet accounts for all products' "$TYPE_FACET" "$PUBLISHED"
DISJ=$(store_search "$PK" '{"entity":"product","filters":{"weight":100},"pagination":{"take":100},"search_options":{"facets":[{"field":"weight","limit":20}],"disjunctive_facets":true}}')
check 'disjunctive weight facet includes unfiltered values' "$(jq -r '[.results[0].facets.weight.values[].value] | length' <<<"$DISJ")" 12
check 'distinct collection.id returns two collections' \
  "$(store_search "$PK" '{"entity":"product","pagination":{"take":100},"search_options":{"distinct":"collection.id"}}' | jq -r '.results[0].hits | length')" 2
check 'match_strategy last accepts hoodie prefix' \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"hood"},"search_options":{"match_strategy":"last"},"pagination":{"take":100}}' | total)" 4
check 'typo tolerance finds hoodie typo' \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"hoddie"},"pagination":{"take":100}}' | total)" 4
check 'disabling typo tolerance rejects hoodie typo' \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"hoddie"},"search_options":{"typo_tolerance":false}}' | total)" 0
check 'variant SKU is searchable' \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"E2E-CLASSIC-HOODIE-S"}}' | total)" 1
PAGES=$(store_search "$PK" '{"entity":"product","pagination":{"skip":1,"take":2}}')
check 'pagination returns requested page size' "$(jq -r '.results[0].hits | length' <<<"$PAGES")" 2
check 'pagination preserves total count' "$(jq -r '.results[0].metadata.count' <<<"$PAGES")" "$PUBLISHED"
CURSOR_PAGE=$(store_search "$PK" '{"entity":"product","pagination":{"take":5}}')
CURSOR=$(jq -r '.results[0].metadata.next_cursor // empty' <<<"$CURSOR_PAGE")
FIRST_CURSOR=$CURSOR
CURSOR_IDS=$(jq -r '.results[0].hits[].id' <<<"$CURSOR_PAGE")
while [ -n "$CURSOR" ]; do
  CURSOR_BODY=$(jq -nc --arg cursor "$CURSOR" '{entity:"product",pagination:{take:5,cursor:$cursor}}')
  CURSOR_PAGE=$(store_search "$PK" "$CURSOR_BODY")
  CURSOR_IDS=$(printf '%s\n%s' "$CURSOR_IDS" "$(jq -r '.results[0].hits[].id' <<<"$CURSOR_PAGE")")
  CURSOR=$(jq -r '.results[0].metadata.next_cursor // empty' <<<"$CURSOR_PAGE")
done
check 'cursor pagination returns the full product count' "$(printf '%s\n' "$CURSOR_IDS" | sed '/^$/d' | wc -l | tr -d ' ')" "$PUBLISHED"
check 'cursor pagination returns every product once' "$(printf '%s\n' "$CURSOR_IDS" | sed '/^$/d' | sort -u | wc -l | tr -d ' ')" "$PUBLISHED"
check 'skip with cursor is rejected' "$(store_status "$PK" "{\"entity\":\"product\",\"pagination\":{\"skip\":1,\"take\":5,\"cursor\":\"$FIRST_CURSOR\"}}")" 400
check 'invalid cursor is rejected' "$(store_status "$PK" '{"entity":"product","pagination":{"take":5,"cursor":"garbage"}}')" 400

echo "== InstantSearch widgets"
WIDGETS=$(MEDUSA="$MEDUSA" PK="$PK" PUBLISHED="$PUBLISHED" node "$(dirname "$0")/app/instantsearch.mjs" 2>&1)
WIDGETS_EXIT=$?
echo "$WIDGETS"
pass=$((pass + $(grep -c '^  PASS ' <<<"$WIDGETS")))
fail=$((fail + $(grep -c '^  FAIL ' <<<"$WIDGETS")))
check 'InstantSearch test ran to its end' "$WIDGETS_EXIT" 0

echo "== Provider routing and batched search"
wait_for 'seeded Postgres collection index is ready' 1 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_collection\",\"filters\":{\"q\":\"E2E Summer\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"
check 'Postgres collection index searches through store endpoint' \
  "$(store_search "$PK" '{"entity":"product_collection","filters":{"q":"E2E Summer"}}' | total)" 1
BATCH=$(store_search "$PK" '{"queries":[{"entity":"product","filters":{"handle":"classic-hoodie"}},{"entity":"product_collection","filters":{"q":"E2E Winter"}}]}')
check 'batched request returns product and collection results' \
  "$(jq -r '[.results[0].metadata.count,.results[1].metadata.count] | join(",")' <<<"$BATCH")" '1,1'

echo "== Vector and hybrid search"
check 'mapping declares an eight-dimensional vector' \
  "$(curl -s "$ES/$PRODUCT_INDEX/_mapping" | jq -r --arg index "$PRODUCT_INDEX" '.[$index].mappings.properties.embedding | [.type,(.dimension // .dims)] | join(",")')" "$(if [ "$SEARCH_ENGINE" = opensearch ]; then echo knn_vector,8; else echo dense_vector,8; fi)"
VECTOR=$(store_search "$PK" '{"entity":"product","search_options":{"vector":{"field":"embedding","query":"carryall"}},"pagination":{"take":5}}')
check 'vector synonym finds Utility Tote first' \
  "$(jq -r '.results[0].hits[0].document.handle' <<<"$VECTOR")" utility-tote
check 'vector query does not return the embedding' \
  "$(jq -r '.results[0].hits[0].document | has("embedding")' <<<"$VECTOR")" false
check 'plain text query has no carryall matches' \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"carryall"}}' | total)" 0
HYBRID=$(store_search "$PK" '{"entity":"product","filters":{"q":"tote"},"search_options":{"vector":{"field":"embedding","query":"carryall","semantic_ratio":0.5}},"pagination":{"take":5}}')
check 'hybrid search returns results and ranks the matching tote first' \
  "$(jq -r '.results[0].hits[0].document.handle' <<<"$HYBRID")" utility-tote
check 'filter combines with vector search' \
  "$(store_search "$PK" '{"entity":"product","filters":{"categories.name":"Accessories"},"search_options":{"vector":{"field":"embedding","query":"carryall"}}}' | jq -r '[.results[0].hits[].document.categories[].name] | length > 0 and all(. == "Accessories")')" true
VECTOR_FACET=$(store_search "$PK" '{"entity":"product","search_options":{"vector":{"field":"embedding","query":"carryall"},"facets":["categories.name"]}}')
check 'vector search reports count and facets' \
  "$(jq -r --argjson n "$PUBLISHED" '(.results[0].metadata.count == $n) and ([.results[0].facets["categories.name"].values[].count] | add == $n)' <<<"$VECTOR_FACET")" true
check 'precomputed vector value finds Utility Tote first' \
  "$(store_search "$PK" '{"entity":"product","search_options":{"vector":{"field":"embedding","value":[0.01,0.01,0.01,0.01,1.01,0.01,1.01,0.01]}}}' | jq -r '.results[0].hits[0].document.handle')" utility-tote
check 'vector search rejects title ordering' \
  "$(store_status "$PK" '{"entity":"product","search_options":{"vector":{"field":"embedding","query":"carryall"}},"pagination":{"order":{"title":"ASC"}}}')" 400
check 'vector search rejects a vector with the wrong dimensions' \
  "$(store_status "$PK" '{"entity":"product","search_options":{"vector":{"field":"embedding","value":[0.1,0.2]}}}')" 400
VECTOR_BATCH=$(store_search "$PK" '{"queries":[{"entity":"product","filters":{"q":"hoodie"}},{"entity":"product","search_options":{"vector":{"field":"embedding","query":"carryall"}}}]}')
check 'batch supports keyword and vector queries' \
  "$(jq -r '[.results[0].metadata.count > 0,.results[1].hits[0].document.handle == "utility-tote"] | all' <<<"$VECTOR_BATCH")" true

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
# GET _doc is realtime but search only sees the update after the next refresh, so poll.
material_hits() { store_search "$PK_B" '{"entity":"product","filters":{"material":"e2e-unobtainium"}}' | total; }
wait_for "extra graph field is indexed and filterable" 1 material_hits
admin -X DELETE "$MEDUSA/admin/products/$PRODUCT_ID" >/dev/null
wait_for "deleted product is removed from Elasticsearch" 0 bash -c "curl -s \"$ES/\$(product_index)/_doc/$PRODUCT_ID\" | jq -r 'if .found then 1 else 0 end'"

echo "== Category sync"
CAT_ID=$(admin -X POST "$MEDUSA/admin/product-categories" -d '{"name":"E2E Gizmotron","is_active":true,"is_internal":false}' | jq -r .product_category.id)
wait_for "new category is searchable" 1 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_category\",\"filters\":{\"q\":\"Gizmotron\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"
admin -X DELETE "$MEDUSA/admin/product-categories/$CAT_ID" >/dev/null
wait_for "deleted category disappears from search" 0 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_category\",\"filters\":{\"q\":\"Gizmotron\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"

echo "== Related entity sync"
SYNC_DOC=$(curl -s "$ES/$(product_index)/_doc/$(store_search "$PK" '{"entity":"product","filters":{"handle":"classic-hoodie"}}' | jq -r '.results[0].hits[0].id')")
SYNC_ID=$(jq -r '._source.id' <<<"$SYNC_DOC")
VARIANT_ID=$(jq -r '._source.variants[0].id' <<<"$SYNC_DOC")
OLD_SKU=$(jq -r '._source.variants[0].sku' <<<"$SYNC_DOC")
admin -X POST "$MEDUSA/admin/products/$SYNC_ID/variants/$VARIANT_ID" -d '{"sku":"E2E-SYNC-SKU-001"}' >/dev/null
wait_for 'variant SKU update reaches product document' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.variants[] | select(.id == \"$VARIANT_ID\") | .sku == \"E2E-SYNC-SKU-001\"' | sed 's/true/1/;s/false/0/'"
# _doc reads are realtime; search sees the write after the next refresh.
wait_for 'updated variant SKU is searchable' 1 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product\",\"filters\":{\"q\":\"E2E-SYNC-SKU-001\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"
admin -X POST "$MEDUSA/admin/products/$SYNC_ID/variants/$VARIANT_ID" -d "{\"sku\":\"$OLD_SKU\"}" >/dev/null

# Only a product about both a hoodie and a bag scores this high.
close_to_both() {
  store_search "$PK" '{"entity":"product","search_options":{"vector":{"query":"hoodie carryall"},"min_score":0.87}}' \
    | jq -r '[.results[0].hits[].document.handle] | join(",")'
}
check 'no product is close to both meanings yet' "$(close_to_both)" ''
OLD_DESCRIPTION=$(jq '._source.description' <<<"$SYNC_DOC")
admin -X POST "$MEDUSA/admin/products/$SYNC_ID" -d '{"description":"Folds into a carryall"}' >/dev/null
wait_for 'description update reaches the product vector' classic-hoodie close_to_both
admin -X POST "$MEDUSA/admin/products/$SYNC_ID" -d "{\"description\":$OLD_DESCRIPTION}" >/dev/null

OLD_PRICE=$(admin "$MEDUSA/admin/products/$SYNC_ID/variants/$VARIANT_ID?fields=prices.amount,prices.currency_code" | jq -r '.variant.prices[] | select(.currency_code == "usd") | .amount')
admin -X POST "$MEDUSA/admin/products/$SYNC_ID/variants/$VARIANT_ID" -d '{"prices":[{"amount":1,"currency_code":"usd"}]}' >/dev/null
wait_for 'variant price update reaches min_price_usd' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.min_price_usd == 1' | sed 's/true/1/;s/false/0/'"
admin -X POST "$MEDUSA/admin/products/$SYNC_ID/variants/$VARIANT_ID" -d "{\"prices\":[{\"amount\":$OLD_PRICE,\"currency_code\":\"usd\"}]}" >/dev/null
wait_for 'restored variant price reaches min_price_usd' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.min_price_usd > 1' | sed 's/true/1/;s/false/0/'"

# Price list events, on a product the seed's own sale price list doesn't cover.
PL_DOC=$(curl -s "$ES/$(product_index)/_doc/$(store_search "$PK" '{"entity":"product","filters":{"handle":"everyday-hoodie"}}' | jq -r '.results[0].hits[0].id')")
PL_PRODUCT=$(jq -r '._source.id' <<<"$PL_DOC")
PL_VARIANT=$(jq -r '._source.variants[0].id' <<<"$PL_DOC")
BASE_MIN=$(jq -r '._source.min_price_usd' <<<"$PL_DOC")
pl_min() { curl -s "$ES/$(product_index)/_doc/$PL_PRODUCT" | jq -r '._source.min_price_usd'; }
pl_on_sale() { curl -s "$ES/$(product_index)/_doc/$PL_PRODUCT" | jq -r '._source.on_sale_usd'; }
export PL_PRODUCT
export -f pl_min pl_on_sale
check 'price list product starts off sale' "$(jq -r '._source.on_sale_usd' <<<"$PL_DOC")" false
PL_ID=$(admin -X POST "$MEDUSA/admin/price-lists" -d "{\"title\":\"E2E Sync Sale\",\"description\":\"e2e\",\"type\":\"sale\",\"status\":\"active\",\"prices\":[{\"variant_id\":\"$PL_VARIANT\",\"amount\":2,\"currency_code\":\"usd\"}]}" | jq -r '.price_list.id // empty')
wait_for 'price-list.created reaches min_price_usd' 2 pl_min
check 'price-list.created sets on_sale_usd' "$(pl_on_sale)" true
PRICE_ID=$(admin "$MEDUSA/admin/price-lists/$PL_ID?fields=prices.id" | jq -r '.price_list.prices[0].id // empty')
admin -X POST "$MEDUSA/admin/price-lists/$PL_ID/prices/batch" -d "{\"update\":[{\"id\":\"$PRICE_ID\",\"variant_id\":\"$PL_VARIANT\",\"amount\":3,\"currency_code\":\"usd\"}]}" >/dev/null
wait_for 'price-list.prices_updated reaches min_price_usd' 3 pl_min
admin -X POST "$MEDUSA/admin/price-lists/$PL_ID" -d '{"status":"draft"}' >/dev/null
wait_for 'price-list.updated (draft) restores base min_price_usd' "$BASE_MIN" pl_min
admin -X POST "$MEDUSA/admin/price-lists/$PL_ID" -d '{"status":"active"}' >/dev/null
wait_for 'price-list.updated (active) restores sale min_price_usd' 3 pl_min
admin -X POST "$MEDUSA/admin/price-lists/$PL_ID/prices/batch" -d "{\"delete\":[\"$PRICE_ID\"]}" >/dev/null
wait_for 'price-list.prices_removed restores base min_price_usd' "$BASE_MIN" pl_min
admin -X POST "$MEDUSA/admin/price-lists/$PL_ID/prices/batch" -d "{\"create\":[{\"variant_id\":\"$PL_VARIANT\",\"amount\":4,\"currency_code\":\"usd\"}]}" >/dev/null
wait_for 'price-list.prices_added reaches min_price_usd' 4 pl_min
admin -X DELETE "$MEDUSA/admin/price-lists/$PL_ID" >/dev/null && PL_ID=""
wait_for 'price-list.deleted restores base min_price_usd' "$BASE_MIN" pl_min
check 'price-list.deleted clears on_sale_usd' "$(pl_on_sale)" false

TAG_ID=$(jq -r '._source.tags[0].id' <<<"$SYNC_DOC")
OLD_TAG=$(jq -r '._source.tags[0].value' <<<"$SYNC_DOC")
admin -X POST "$MEDUSA/admin/product-tags/$TAG_ID" -d '{"value":"E2E Updated Tag"}' >/dev/null
wait_for 'tag value update reaches product document' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.tags[] | select(.id == \"$TAG_ID\") | .value == \"E2E Updated Tag\"' | sed 's/true/1/;s/false/0/'"
admin -X POST "$MEDUSA/admin/product-tags/$TAG_ID" -d "{\"value\":\"$OLD_TAG\"}" >/dev/null

COLLECTION_ID=$(jq -r '._source.collection.id' <<<"$SYNC_DOC")
OLD_COLLECTION_TITLE=$(jq -r '._source.collection.title' <<<"$SYNC_DOC")
admin -X POST "$MEDUSA/admin/collections/$COLLECTION_ID" -d '{"title":"E2E Summer Updated"}' >/dev/null
wait_for 'collection title update reaches product document' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.collection.title == \"E2E Summer Updated\"' | sed 's/true/1/;s/false/0/'"
admin -X POST "$MEDUSA/admin/collections/$COLLECTION_ID" -d "{\"title\":\"$OLD_COLLECTION_TITLE\"}" >/dev/null

TYPE_ID=$(jq -r '._source.type.id' <<<"$SYNC_DOC")
OLD_TYPE=$(jq -r '._source.type.value' <<<"$SYNC_DOC")
admin -X POST "$MEDUSA/admin/product-types/$TYPE_ID" -d '{"value":"E2E Apparel Updated"}' >/dev/null
wait_for 'product type update reaches product document' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.type.value == \"E2E Apparel Updated\"' | sed 's/true/1/;s/false/0/'"
admin -X POST "$MEDUSA/admin/product-types/$TYPE_ID" -d "{\"value\":\"$OLD_TYPE\"}" >/dev/null

CAT_SYNC_ID=$(jq -r '._source.categories[0].id' <<<"$SYNC_DOC")
OLD_CAT_NAME=$(jq -r '._source.categories[0].name' <<<"$SYNC_DOC")
admin -X POST "$MEDUSA/admin/product-categories/$CAT_SYNC_ID" -d '{"name":"E2E Apparel Renamed"}' >/dev/null
wait_for 'category rename reaches product document' 1 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.categories[] | select(.id == \"$CAT_SYNC_ID\") | .name == \"E2E Apparel Renamed\"' | sed 's/true/1/;s/false/0/'"
admin -X POST "$MEDUSA/admin/product-categories/$CAT_SYNC_ID" -d "{\"name\":\"$OLD_CAT_NAME\"}" >/dev/null

# POST /admin/sales-channels/:id/products emits product.updated for the linked
# products, so the link reaches the index on its own; then verify the followed
# sales-channel.deleted event.
SC_SYNC=$(admin -X POST "$MEDUSA/admin/sales-channels" -d '{"name":"E2E Sync Channel"}')
SC_SYNC_ID=$(jq -r '.sales_channel.id' <<<"$SC_SYNC")
admin -X POST "$MEDUSA/admin/sales-channels/$SC_SYNC_ID/products" -d "{\"add\":[\"$SYNC_ID\"]}" >/dev/null
# The deletion finds its products by searching the index, so wait until the link
# is searchable: reading the document by id already shows it before the refresh.
wait_for 'sales channel link indexes the channel' 1 bash -c "curl -s \"$ES/\$(product_index)/_count?q=sales_channel_ids:$SC_SYNC_ID\" | jq -r .count"
admin -X DELETE "$MEDUSA/admin/sales-channels/$SC_SYNC_ID" >/dev/null
wait_for 'sales channel deletion removes channel from product document' 0 bash -c "curl -s \"$ES/\$(product_index)/_doc/$SYNC_ID\" | jq -r '._source.sales_channel_ids | any(. == \"$SC_SYNC_ID\")' | sed 's/true/1/;s/false/0/'"

echo "== Search by locale"
translate() { admin -X POST "$MEDUSA/admin/translations/batch" -d "$1"; }
# in_locale <entity> <locale> <q>
in_locale() {
  store_search "$PK" "{\"entity\":\"$1\",\"filters\":{\"q\":\"$3\"},\"search_options\":{\"locales\":[\"$2\"]},\"pagination\":{\"take\":100}}"
}
locale_total() { in_locale "$@" | total; }
check 'nothing is translated yet' "$(locale_total product de-DE Schuh)" 0
TR_PRODUCT=$(translate "{\"create\":[{\"reference\":\"product\",\"reference_id\":\"$SYNC_ID\",\"locale_code\":\"de-DE\",\"translations\":{\"title\":\"Bequeme Schuhe\"}}]}" | jq -r '.created[0].id')
wait_for 'new translation is found by its German singular' 1 locale_total product de-DE Schuh
check 'hit shows the translated title and no copies' \
  "$(in_locale product de-DE Schuh | jq -r '.results[0].hits[0].document | [.title, has("localized")] | join(",")')" 'Bequeme Schuhe,false'
check 'language without region matches the locale' "$(locale_total product de Schuh)" 1
check 'other locales do not find the translation' "$(locale_total product fr-FR Schuh)" 0
check 'translation is not searched without a locale' \
  "$(store_search "$PK" '{"entity":"product","filters":{"q":"Schuh"}}' | total)" 0
check 'untranslated product is found in its original language' "$(locale_total product de-DE tote)" 1
check 'unknown locale is rejected' \
  "$(store_status "$PK" '{"entity":"product","search_options":{"locales":["ja"]}}')" 400
TR_CATEGORY=$(translate "{\"create\":[{\"reference\":\"product_category\",\"reference_id\":\"$CAT_SYNC_ID\",\"locale_code\":\"de-DE\",\"translations\":{\"name\":\"Oberbekleidung\"}}]}" | jq -r '.created[0].id')
wait_for 'category translation is searchable' 1 locale_total product_category de-DE Oberbekleidung
wait_for 'category translation reaches its products' "$APPAREL_FACET" locale_total product de-DE Oberbekleidung
translate "{\"update\":[{\"id\":\"$TR_PRODUCT\",\"translations\":{\"title\":\"Bequeme Stiefel\"}}]}" >/dev/null
wait_for 'changed translation is searchable' 1 locale_total product de-DE Stiefel
translate "{\"delete\":[\"$TR_PRODUCT\",\"$TR_CATEGORY\"]}" >/dev/null
wait_for 'deleted translation is no longer found' 0 locale_total product de-DE Stiefel
wait_for 'deleted category translation is no longer found' 0 locale_total product_category de-DE Oberbekleidung

echo "== Postgres collection index live sync"
LIVE_COLLECTION=$(admin -X POST "$MEDUSA/admin/collections" -d '{"title":"E2E Live Collection"}')
LIVE_COLLECTION_ID=$(jq -r '.collection.id' <<<"$LIVE_COLLECTION")
wait_for 'new Postgres collection is searchable' 1 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_collection\",\"filters\":{\"q\":\"E2E Live Collection\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"
admin -X DELETE "$MEDUSA/admin/collections/$LIVE_COLLECTION_ID" >/dev/null
wait_for 'deleted Postgres collection disappears' 0 bash -c "curl -s -X POST '$MEDUSA/store/search' -H 'x-publishable-api-key: $PK' -H 'Content-Type: application/json' -d '{\"entity\":\"product_collection\",\"filters\":{\"q\":\"E2E Live Collection\"}}' | jq -r '.results[0].metadata.count // (.results[0].hits|length)'"

# cleanup
admin -X DELETE "$MEDUSA/admin/products/$DRAFT_ID" >/dev/null
admin -X POST "$MEDUSA/admin/api-keys/$KEY_B_ID/revoke" >/dev/null
admin -X DELETE "$MEDUSA/admin/api-keys/$KEY_B_ID" >/dev/null
admin -X DELETE "$MEDUSA/admin/sales-channels/$SC_B" >/dev/null
[ -z "${SC_SYNC_ID:-}" ] || admin -X DELETE "$MEDUSA/admin/sales-channels/$SC_SYNC_ID" >/dev/null
[ -z "${LIVE_COLLECTION_ID:-}" ] || admin -X DELETE "$MEDUSA/admin/collections/$LIVE_COLLECTION_ID" >/dev/null
[ -z "${PL_ID:-}" ] || admin -X DELETE "$MEDUSA/admin/price-lists/$PL_ID" >/dev/null

echo
echo "passed: $pass  failed: $fail"
[ "$fail" -eq 0 ]
