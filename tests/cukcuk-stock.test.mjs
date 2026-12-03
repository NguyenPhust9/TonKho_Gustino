import test from 'node:test'
import assert from 'node:assert/strict'
import { getAllStockSummaries, getAllInventoryCatalogs, getStockSummary } from '../cukcuk-stock.mjs'

function useTestAuth(t) {
  const previous = Object.fromEntries(['CUKCUK_APP_ID', 'CUKCUK_DOMAIN', 'CUKCUK_SECRET_KEY'].map((key) => [key, process.env[key]]))
  Object.assign(process.env, { CUKCUK_APP_ID: 'api-test-app', CUKCUK_DOMAIN: 'api-test-domain', CUKCUK_SECRET_KEY: 'api-test-key' })
  t.after(() => { for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value })
}

test('exports every catalog page for every branch, including inactive items', async (t) => {
  useTestAuth(t)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname
    const body = options.body && JSON.parse(options.body)
    if (path === '/api/Account/Login') return Response.json({ Success: true, Data: { AccessToken: 'test', CompanyCode: 'test' } })
    if (path === '/api/v1/branchs/all') return Response.json({ Success: true, Data: [{ Id: 'a', Code: 'A', Name: 'A' }, { Id: 'b', Code: 'B', Name: 'B' }] })
    assert.equal(path, '/api/v1/inventoryitems/paging')
    assert.equal(body.IncludeInactive, true)
    requests.push([body.BranchId, body.Page])
    const total = body.BranchId === 'a' ? 153 : 1
    const start = (body.Page - 1) * body.Limit
    const Data = Array.from({ length: Math.min(body.Limit, total - start) }, (_, index) => ({ Id: `${body.BranchId}-${start + index}`, Inactive: true, Description: '8 cái' }))
    return Response.json({ Success: true, Data, Total: total })
  })
  const catalog = await getAllInventoryCatalogs()
  assert.deepEqual(requests, [['a', 1], ['a', 2], ['b', 1]])
  assert.deepEqual(catalog.branches.map(({ items }) => items.length), [153, 1])
  assert.equal(catalog.branches[0].items[152].Description, '8 cái')
})

test('loads descriptions through Open Platform only and joins catalog items by ID', async (t) => {
  useTestAuth(t)
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.origin, 'https://graphapi.cukcuk.vn')
    paths.push(parsed.pathname)
    const body = options.body && JSON.parse(options.body)
    let Data
    if (parsed.pathname === '/api/Account/Login') {
      assert.deepEqual(Object.keys(body).sort(), ['AppID', 'Domain', 'LoginTime', 'SignatureInfo'])
      Data = { AccessToken: 'test-token', CompanyCode: 'test-company' }
    } else {
      assert.equal(options.headers.Authorization, 'Bearer test-token')
      if (parsed.pathname === '/api/v1/branchs/all') Data = [{ Id: 'branch', Code: 'B001', Name: '15H' }]
      else if (parsed.pathname === '/api/v1/stock/summary/paging') {
        assert.equal(body.FromDate, '2026-10-01T00:00:00')
        assert.equal(body.ToDate, '2026-11-16T23:59:59')
        Data = [{ InventoryItemId: 'cake', InventoryItemCode: 'BABAVOMO', UnitName: 'Phần', EndingStock: 26.6 }]
      } else if (parsed.pathname === '/api/v1/inventoryitems/paging') {
        assert.equal(body.BranchId, 'branch')
        Data = [{ Id: 'cake', Code: 'BABAVOMO', UnitName: 'Phần', Description: '5 CÁI' }]
      } else assert.fail(`Unexpected API path: ${parsed.pathname}`)
    }
    return Response.json({ Success: true, Data, Total: Array.isArray(Data) ? Data.length : 0 })
  })
  const data = await getAllStockSummaries({ fromDate: '2026-10-01', toDate: '2026-11-16' })
  assert.equal(paths.filter((path) => path === '/api/Account/Login').length, 1)
  assert.equal(data.rows[0].Description, '5 CÁI')
  assert.equal(data.rows[0].DisplayEndingStock, 133)
  assert.equal(data.rows[0].DisplayUnitName, 'Cái')
  assert.equal(data.rows[0].EndingStock, 26.6)
})

const kitchenStockId = '92e53d3f-28b9-48e2-82b7-579ce98cd98b'
const kitchenStock = { StockId: kitchenStockId, StockCode: 'BTT', StockName: 'Bếp Trung Tâm', BranchId: 'kitchen', Inactive: false }

test('single and all-branch reports restrict every kitchen page to BTT while preserving shop totals', async (t) => {
  useTestAuth(t)
  const stockRequests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    const body = options.body && JSON.parse(options.body)
    let Data, Total
    if (parsed.pathname === '/api/Account/Login') Data = { AccessToken: 'test', CompanyCode: 'test' }
    else if (parsed.pathname === '/api/v1/branchs/all') Data = [{ Id: 'kitchen', Code: 'B006', Name: 'BẾP TRUNG TÂM' }, { Id: 'shop', Code: 'B001', Name: '15H' }]
    else if (parsed.pathname === '/api/v1/stock/get-all') {
      assert.equal(parsed.searchParams.get('branchID'), 'kitchen')
      Data = [{ ...kitchenStock, StockId: '16e86864-c614-400f-9c5b-cdbb131dd60f', StockCode: 'KBC' }, kitchenStock]
    } else if (parsed.pathname === '/api/v1/stock/summary/paging') {
      stockRequests.push(body)
      assert.equal(body.FromDate, '2026-10-31T00:00:00')
      assert.equal(body.ToDate, '2026-12-03T23:59:59')
      if (body.BranchId === 'kitchen') {
        assert.equal(body.StockId, kitchenStockId)
        Total = 101
        Data = body.Page === 1
          ? Array.from({ length: 100 }, (_, index) => ({ InventoryItemId: `k${index}`, InventoryItemCode: index ? `ITEM${index}` : 'HDR', UnitName: 'Kg', EndingStock: index ? 1 : 2.98, StockId: kitchenStockId, StockCode: 'BTT' }))
          : [{ InventoryItemId: 'last', InventoryItemCode: 'LAST', UnitName: 'Kg', EndingStock: 3, StockId: kitchenStockId, StockCode: 'BTT' }]
      } else {
        assert.equal(body.BranchId, 'shop')
        assert.equal(Object.hasOwn(body, 'StockId'), false)
        Data = [{ InventoryItemId: 'shop-hdr', InventoryItemCode: 'HDR', UnitName: 'Kg', EndingStock: 20 }]
      }
    } else if (parsed.pathname === '/api/v1/inventoryitems/paging') Data = []
    else assert.fail(`Unexpected API path: ${parsed.pathname}`)
    return Response.json({ Success: true, Data, Total: Total ?? (Array.isArray(Data) ? Data.length : 0) })
  })
  const dates = { fromDate: '2026-10-31', toDate: '2026-12-03' }
  const single = await getStockSummary({ ...dates, branchCode: 'B006' })
  const all = await getAllStockSummaries(dates)
  assert.equal(single.total, 101)
  assert.equal(single.rows.find((row) => row.InventoryItemCode === 'HDR').EndingStock, 2.98)
  const kitchenRows = all.rows.filter((row) => row.BranchCode === 'B006')
  assert.equal(kitchenRows.length, 101)
  assert.ok(kitchenRows.every((row) => row.StockCode === 'BTT' && row.StockId === kitchenStockId))
  assert.equal(kitchenRows.find((row) => row.InventoryItemCode === 'HDR').EndingStock, 2.98)
  assert.equal(all.rows.find((row) => row.BranchCode === 'B001').EndingStock, 20)
  assert.deepEqual(stockRequests.filter((body) => body.BranchId === 'kitchen').map((body) => [body.Page, body.StockId]), [[1, kitchenStockId], [2, kitchenStockId], [1, kitchenStockId], [2, kitchenStockId]])
})

test('an unavailable or ambiguous BTT warehouse never falls back to aggregated stock', async (t) => {
  for (const [name, warehouses] of [
    ['missing', []],
    ['inactive', [{ ...kitchenStock, Inactive: true }]],
    ['other branch', [{ ...kitchenStock, BranchId: 'other' }]],
    ['ambiguous', [kitchenStock, { ...kitchenStock, StockId: '16e86864-c614-400f-9c5b-cdbb131dd60f' }]],
    ['empty GUID', [{ ...kitchenStock, StockId: '00000000-0000-0000-0000-000000000000' }]]
  ]) {
    await t.test(name, async (t) => {
      useTestAuth(t)
      let stockCalls = 0
      t.mock.method(globalThis, 'fetch', async (url) => {
        const path = new URL(url).pathname
        let Data
        if (path === '/api/Account/Login') Data = { AccessToken: 'test', CompanyCode: 'test' }
        else if (path === '/api/v1/branchs/all') Data = [{ Id: 'kitchen', Code: 'B006', Name: 'BẾP TRUNG TÂM' }]
        else if (path === '/api/v1/stock/get-all') Data = warehouses
        else { stockCalls++; Data = [] }
        return Response.json({ Success: true, Data })
      })
      await assert.rejects(getStockSummary({ branchCode: 'B006', fromDate: '2026-12-01', toDate: '2026-12-03' }), /kho BTT.*B006/)
      assert.equal(stockCalls, 0)
    })
  }
})
