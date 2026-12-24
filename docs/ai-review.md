# AI Review 報告：訂單、付款、運費、購物車

- 審查日期：2026-12-24
- 審查者：`security-reviewer`、`code-reviewer`（唯讀審查）、`test-runner`（執行測試）
- 範圍：訂單、付款（綠界 ECPay）、運費、購物車與相關測試
- 本次**未修改任何程式碼**。以下發現皆來自 SubAgent 的靜態閱讀，**尚未由人工或測試重現**，修正前請先確認。

## 修正狀態

審查後已修正下列項目，修正後 `test:unit`（56 通過、1 跳過）與 `test:integration`（11 通過）皆通過。

| 編號 | 狀態 | 修正內容 |
|---|---|---|
| A1 | 已修正 | `GET /api/orders/:id` 改用 `findOrderForUser`，他人訂單回 404；補測試 |
| A2 | 已修正 | 付款成功的回應缺少或不符 CheckMacValue 一律拒絕；補「缺簽章」測試 |
| A4 | 部分修正 | `ECPAY_ENV=production` 缺金鑰、`NODE_ENV=production` 缺 `ADMIN_PASSWORD` 時啟動失敗；非 production 仍保留預設值 |
| A5 | 已修正 | PATCH 改用 `parsePositiveInteger`，並補商品不存在的 404 防呆；補測試 |
| A6 | 部分修正 | 扣庫存加上 `AND stock >= ?` 並檢查 `changes`，不足時整筆回滾並回 `STOCK_INSUFFICIENT`；補測試。重複提交防護未做 |
| A11 | 已修正 | 模擬付款與 check-payment 檢查 UPDATE 的 `changes` |
| A3 | 未修正 | 「滿 1,500」是否含等於需先與需求確認，`.skip` 測試仍保留 |
| A7、A8、A9、A10 | 未修正 | 需設計決策（訂單逾時、token 撤銷、rate limit、notify 端點） |
| A13 與其他 Low | 未修正 | 另行處理 |

## 1. 測試結果（審查當時，修正前）

| 指令 | 結果 |
|---|---|
| `npm run test:unit` | 7 個檔案，54 通過、1 跳過、0 失敗 |
| `npm run test:integration` | 1 個檔案，10 通過、0 失敗、0 跳過 |
| `npm run test:e2e` | 未執行（會寫入開發 DB 並連綠界 staging） |

- 第一次執行失敗，原因是專案尚未安裝套件（沒有 `node_modules`）。已用 `npm ci` 安裝後重跑。
- 唯一被跳過的是 `tests/shipping.test.js:29`，見 A3。
- 所有測試通過，但下列多數問題**現有測試都抓不到**（見各項的「測試缺口」）。
- `npm ci` 顯示 20 個相依套件漏洞（4 critical、5 high、11 moderate），尚未逐一檢視，建議另行跑 `npm audit` 評估。

## 2. 問題總表

| 編號 | 嚴重度 | 問題 | 位置 | 來源 |
|---|---|---|---|---|
| A1 | High | 訂單詳情沒檢查擁有者（IDOR） | `src/routes/orderRoutes.js:350-357` | 兩者 |
| A2 | High | QueryTradeInfo 缺少 CheckMacValue 時略過驗簽 | `src/services/paymentService.js:11-17` | 兩者 |
| A3 | High | 運費免運門檻邊界與規格不一致，且對應測試被 skip | `src/utils/shipping.js:40`、`tests/shipping.test.js:29` | code |
| A4 | High | 預設管理員帳密與 ECPay 金鑰有硬編碼 fallback | `src/database.js:116-117`、`src/utils/ecpay.js:4-6` | security |
| A5 | Medium | 購物車 PATCH 數量驗證不足 | `src/routes/cartRoutes.js:296-299、311` | 兩者 |
| A6 | Medium | 庫存檢查與扣庫存的保護不足、重複提交無防護 | `src/routes/orderRoutes.js:157-175`、`src/services/orderService.js:83,86-109` | code |
| A7 | Medium | 未付款 / 失敗訂單永久鎖定庫存，無逾時與回補 | `src/services/orderService.js:103-106`、`orderRoutes.js:459-460` | 兩者 |
| A8 | Medium | 管理員 role 取自 JWT，不查 DB，token 7 天有效 | `src/middleware/authMiddleware.js:27-31` | security |
| A9 | Medium | 登入 / 註冊 / 建單無 rate limit，密碼規則弱 | `src/routes/authRoutes.js:99、120、216` | security |
| A10 | Medium | 沒有 ECPay notify（ReturnURL）端點 | `src/utils/ecpay.js:114` | security |
| A11 | Medium | 模擬付款與 check-payment 未檢查 UPDATE 的 `changes` | `src/routes/orderRoutes.js:451-462、521` | code |
| A12 | Medium | 測試缺口（見 4） | `tests/` | code |
| A13 | Low | 其他小項（見 3.3） | 多處 | 兩者 |

## 3. 詳細說明

### 3.1 High

**A1. 訂單詳情 IDOR**
- `GET /api/orders/:id` 呼叫 `findOrderById(req.params.id)`，查詢沒有 `user_id`。任何登入者取得他人訂單 UUID，就能讀到收件人姓名、Email、地址與品項。
- 規格 `docs/FEATURES.md:291` 要求「他人訂單視為 404」。同檔的 pay 與 check-payment 已使用 `findOrderForUser`，只有這條漏掉。
- 建議：改用 `findOrderForUser(id, req.user.userId)`。
- 測試缺口：`tests/orders.test.js` 沒有「使用者 B 讀使用者 A 訂單應 404」。

**A2. 驗簽可被繞過**
- `paymentService.js` 的驗證寫成 `if (tradeInfo.CheckMacValue && !verify...)`，回應缺少 CheckMacValue 就整段跳過。後續只比對 `MerchantTradeNo` 與 `TradeAmt`，這兩個值都可偽造。
- 規格 `docs/FEATURES.md:380` 要求先驗證 CheckMacValue。
- 建議：`TradeStatus === '1'` 時，CheckMacValue 必須存在且驗證通過，否則視為失敗。另可比對 `MerchantID`，並為 fetch 加 timeout 與 https 限制。
- 測試缺口：`tests/integration/order-checkout.integration.test.js:428-433` 只測「簽章錯誤」，沒測「缺少簽章」。

**A3. 免運門檻邊界**
- `qualifiesForFreeShipping` 使用 `subtotal > 1500`，規格 `docs/FEATURES.md:232` 寫「滿 1,500 元」。小計剛好 1500 時會多收運費。
- 對應的邊界測試被 `it.skip`，所以沒有被抓到。目前實際行為與被跳過的斷言相反。
- 建議：先與需求確認「滿」是否含等於。含則改 `>=` 並移除 `.skip`；不含則改規格文件並把測試改成斷言 1500 要收運費。無論哪種都不應保留 skip。

**A4. 硬編碼的預設值**
- 未設定 `ADMIN_EMAIL` / `ADMIN_PASSWORD` 時，會種入 `admin@hexschool.com` / `12345678`，且公開於 `.env.example` 與文件。
- ECPay 的 MerchantID、HashKey、HashIV 缺省時使用公開的 staging 值。正式環境漏設變數時不會報錯，而是用公開金鑰簽章。
- 建議：production 缺少這些環境變數時拒絕啟動；種子管理員改為必須由環境變數提供強密碼。

### 3.2 Medium

**A5. 購物車 PATCH 數量驗證**
- 只用 `Number(quantity)` 加 `isNaN`。POST 使用 `parsePositiveInteger`，PATCH 沒有。規格 `docs/FEATURES.md:191、202` 要求正整數，錯誤碼 `VALIDATION_ERROR`。
- 兩位審查者對後果的描述不同，需實測確認：
  - code-reviewer：`0`、負數、小數會被寫進 DB，造成負小計，負數還會讓庫存被「加回去」。
  - security-reviewer：`0` 與負數會違反 `CHECK(quantity>0)`，丟 SQLite 例外而回 500；`1.5` 會存成 REAL，使金額變小數，導致與綠界 `TradeAmt` 比對失敗。
- 建議：PATCH 改用 `parsePositiveInteger`，並設定數量上限（例如 99）。
- 測試缺口：`tests/cart.test.js:100` 只涵蓋 POST 的非整數。

**A6. 庫存與重複提交**
- 購物車讀取與庫存檢查在 `db.transaction()` 之前；`UPDATE products SET stock = stock - ?` 沒有 `AND stock >= ?`，也沒檢查 `changes`。
- 兩位審查者的判斷有差異：security-reviewer 認為 better-sqlite3 為同步 API，單一程序下檢查與扣庫存之間沒有 await，無競態。code-reviewer 認為多程序部署，或 schema 沒有 `CHECK(stock >= 0)` 時可能超賣。尚未確認 `src/database.js` 的 products 是否有此 CHECK。
- 重複提交：同一會員快速連點，若第二次在第一次清空購物車前進入，可能建出兩張單。
- 建議：把讀車、檢查、計算金額移進 transaction，或在 UPDATE 加 `AND stock >= ?` 並檢查 `changes === 1`，不足就 throw 回滾並回 `STOCK_INSUFFICIENT`。

**A7. 庫存鎖定**
- 建單即扣庫存，pending 訂單沒有逾時取消，`failed` 也不回補庫存。FEATURES.md 與計畫都沒定義此行為（規格缺口）。
- 因註冊門檻低且無 rate limit，可被用來耗盡熱門商品庫存。
- 建議：與需求確認後加入逾時取消與回補；至少在文件記錄「failed 不回補」是否為刻意設計。

**A8. 管理員 role**
- `authMiddleware` 雖查使用者是否存在，但 role 沿用 token 內的值。被降權的管理員在 token 過期（7 天）前仍保有後台權限，且無撤銷機制。
- 建議：role 從 DB 讀取，或縮短有效期並加撤銷機制。`dualAuth` 與 `authMiddleware` 驗證邏輯重複，建議抽成共用函式。

**A9. Rate limit 與密碼規則**
- 登入、註冊、建單都沒有 rate limit，也無帳號鎖定；密碼僅要求長度 ≥ 6。`bcrypt.compareSync` 在高併發下會阻塞 event loop。

**A10. 沒有 notify 端點**
- `ReturnURL` 指向 `/ecpay/notify`，但沒有此路由，付款完全依賴使用者手動觸發 check-payment。使用者付款後沒回站就不會入帳，也代表沒有 server notify 的驗簽與防重放實作。
- 若日後新增，必須驗 CheckMacValue（`timingSafeEqual`）、比對訂單編號與金額、以 `WHERE status='pending'` 保持冪等，最後回 `1|OK`。

**A11. 付款更新未檢查 `changes`**
- 模擬付款的 `UPDATE ... WHERE status='pending'` 沒檢查 `changes` 就回「付款成功」；`markOrderPaid` 的回傳值也沒被使用。併發時可能回報與實際狀態不符。
- 建議：`changes === 0` 時回 400 `INVALID_STATUS`。

### 3.3 Low

- 付款表單頁 `src/routes/pageRoutes.js:61-72` 不需驗證、不檢查擁有者，拿到訂單 UUID 即可看到金額與交易編號（文件已列為已知限制）。
- 頁面渲染錯誤直接回傳 `err.message`（`pageRoutes.js:9、17`、`app.js:50`），與文件「500 不洩露細節」不一致。
- `X-Session-Id` 無格式與長度限制；知道他人 session id 即可讀寫其購物車，並可能被 `mergeGuestCart` 併入。
- 收件人姓名、地址、email 無長度上限。
- email 大小寫敏感，`A@x.com` 與 `a@x.com` 可分別註冊。
- `ecpay.js:46-48` 的 CheckMacValue 排序使用 `localeCompare`，依賴 locale，建議改為純 ASCII 比較。
- `ecpay.js:158-166` 的 QueryTradeInfo fetch 沒有 timeout。
- `app.js` 沒有 helmet 等安全標頭或 CSP。
- `cartRoutes.js:310-313`：商品被刪除後 `product` 可能為 `undefined`，會因 `product.stock` 拋例外回 500，需加空值檢查。
- OpenAPI：GET `/api/orders` 的 schema 缺少 `is_remote_area`、`is_express`（`serializeOrder` 有回傳）。
- `docs/FEATURES.md:17` 的測試數量（55 項 Unit/API、10 項 Integration）未核對，且有 1 個 skip，計數可能不準。

## 4. 測試缺口（A12）

建議補上的案例：

1. 他人訂單詳情回 404（A1）。
2. `check-payment` 回應缺少 CheckMacValue 應判失敗（A2）。
3. 小計剛好 1500 的運費（A3，移除 skip）。
4. 購物車 PATCH 的 `0`、負數、小數、空字串、`null`、`true`（A5）。
5. 下單後庫存被扣、購物車被清空；庫存不足 `STOCK_INSUFFICIENT`（可能已在 integration 測試，尚未確認）。
6. 非法 `shippingMethod`、非 boolean 的 `isRemoteArea` / `isExpress`。
7. `check-payment` 各分支。

## 5. 已確認沒問題

- 訂單建立 transaction 順序為「建立訂單 → 寫入品項快照 → 扣庫存 → 清空購物車」，與 CLAUDE.md 一致。
- 建單僅支援 JWT；價格取自 DB、運費與總額由伺服器計算，不信任前端。
- SQL 全部參數化；JWT 指定 HS256，`JWT_SECRET` 未設定時啟動即終止。
- 密碼使用 bcrypt，登入對「帳號不存在」與「密碼錯誤」回相同訊息。
- `PATCH /:id/pay` 以 `testEnvOnly` 限制，並檢查擁有者；`markOrderPaid` 以 `WHERE status='pending'` 保持冪等。
- EJS 僅對 body 與 include 使用 `<%-`，其餘為 `<%= %>`。
- API 回應格式統一為 `{ data, error, message }`。
- 沒有被刪除、註解掉或 `.only` 的測試；唯一的 skip 見 A3。
- 測試隔離符合規則：Vitest 使用 `:memory:`，integration 的 global setup 會阻擋動到 `database.sqlite`。

## 6. 審查限制

- `security-reviewer` 未逐行讀完 `adminProductRoutes.js`、tests 全文與其他 `public/js/pages/*.js`。
- `code-reviewer` 未讀 `tests/integration/order-checkout.integration.test.js` 與 `check-payment` 的測試，也未讀 `src/database.js`。
- git 只有一筆 initial commit，沒有 diff 可比對；`docs/plans/` 只有 `.gitkeep`，沒有計畫可對照。

## 7. 建議的修正順序

1. A1、A2、A5：改動小、風險明確，並同步補測試。
2. A3：先確認需求再動手。
3. A4、A8、A9：上線前必須處理。
4. A6、A7、A10、A11：與需求方確認取消、回補與 notify 的設計後處理。
