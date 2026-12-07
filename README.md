# P2 sections owned by Xuan Mai Tran (@keasark)

> Commit this file from your own GitHub account on branch `p2/analysis-models` and open a pull request; another member reviews it.

## 5 Analysis Models



### 5.1 Conceptual domain model

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<tbody>
<tr class="odd">
<img width="2027" height="869" alt="conceptual_domain_model" src="https://github.com/user-attachments/assets/54a1eb6b-6c57-4a65-9f61-3529e91d63bd" />
<p><strong>Figure 3. Conceptual domain model (analysis), revised after the interview.</strong> Fifteen concepts with attributes and multiplicities, no operations and no technology. The payment gateway is outside our boundary and is not modelled: we keep only what it tells us (Payment.result and gatewayReference). A TableCheck groups every order of a table session (CR-11) and is what a Bill is drawn from; the Cart belongs to the table session, so all phones at the table share it (CR-17). A declined attempt is still a Payment, which is why a Bill has 0..* payments.</p></td>
</tr>
</tbody>
</table>

| **Item an actor supplies or reads** | **Use case step** | **Home in the domain model**                                      |
|-------------------------------------|-------------------|-------------------------------------------------------------------|
| table link (from the QR code)       | UC-01 (1)         | Table.tableLink                                                   |
| item, options, quantity, note       | UC-01 (3), (5)    | CartLine.chosenOptions, quantity, note → OrderLine                |
| order number, status, total         | UC-01 (14)        | Order.orderNumber, status, total                                  |
| status chosen, cancel reason        | UC-03 (2)–(6), 2a | StatusChange.newStatus, reason                                    |
| time since received                 | UC-03 (0)         | Order.receivedAt (elapsed time is derived)                        |
| amount due, orders covered          | UC-07 (2), (3)    | Bill.amountDue; Bill covers Order                                 |
| receipt: amount, time, reference    | UC-07 (7)         | Payment.amount, recordedAt, gatewayReference                      |
| card details                        | UC-07 (5)         | None — entered on the gateway's page only (CON-02)                |
| chosen language                     | UC-01 (2)         | TableSession.language; MenuItem name and description per language |
| allergens                           | UC-01 (4)         | MenuItem.allergens                                                |
| server's confirmation               | UC-03 (2)         | StatusChange (newStatus Received, by a StaffMember)               |
| cancelled line, reason              | UC-03 6a          | OrderLine.cancelled, cancelReason                                 |

### 5.2 Analysis objects

<img width="771" height="446" alt="Screenshot 2026-11-08 at 20 12 11" src="https://github.com/user-attachments/assets/f37efa12-9473-4f8a-b228-0810b809ee80" />


### 5.3 UC-01 Place Order — scenario table and analysis sequence diagram

**Trivial steps (no row):** (0) the card is physical; (3), (9) the customer only selects; (4), (10) show data the TableMenu already holds; (15) the customer reads. **Non-trivial:** (1)–(2) open the table and fetch the menu; (5)–(8) price and add a line; (11)–(14) check, record and queue the order.
<img width="1650" height="953" alt="member04_UC-01_scenario_table" src="https://github.com/user-attachments/assets/9a2e96a6-5f1b-429b-8374-28facde3b973" />

<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<tbody>
<tr class="odd">
<img width="1607" height="979" alt="member04_UC-01_sequence_diagram" src="https://github.com/user-attachments/assets/5b2485f1-83ec-45cc-a1ca-6ddff83debf2" />

<p><strong>Figure 4. UC-01 analysis sequence diagram (revised). Messages 1–24 correspond to the revised scenario table rows one for one; each message name is a shortened form of the corresponding action. The Customer interacts directly with TableMenu, eliminating the Table and TableSession objects from the sequence diagram. TableMenu controls the main ordering process from message 1 through message 24, while returns are represented by dashed, unnumbered arrows. TableMenu retrieves the menu categories, items, options, and empty cart (4–7), displays the menu to the Customer (8), and handles item selection and pricing (9–12). The Customer adds the selected item to the cart (13), and TableMenu forwards the request to Cart (14). Cart creates a CartLine (15) and recalculates its total through a self-call (16, case D). When the Customer submits the order (18), TableMenu performs an internal session validation (19) before requesting Cart to process the order (20). Cart creates the Order (21), and Order creates an OrderLine for each cart line (22). TableMenu directly notifies the Employee of the new order (23) and confirms the order number, status, and total to the Customer (24). Bill and Payment are not included because they are outside the scope of UC-01.</p></td>
</tr>
</tbody>
</table>

### 5.4 UC-07 Pay Bill — scenario table and analysis sequence diagram

**Trivial steps (no row):** (0) the status page already holds the orders; (8) the customer reads. **Outside our system (no row):** (5) the customer types card details on the gateway's page. **Non-trivial:** (1)–(4) build and show the bill; (6) record the result and mark orders paid; (7) show the receipt.</p></td>
<img width="693" height="274" alt="member04_UC-07_scenario_table" src="https://github.com/user-attachments/assets/ff81ee59-f292-4028-b4b6-620d3b07b76e" />


<table>
<colgroup>
<col style="width: 100%" />
</colgroup>
<tbody>
<tr class="odd">
<img width="1620" height="1010" alt="member04_UC07_sequence_diagram" src="https://github.com/user-attachments/assets/24ed8666-e1c0-4f4c-b7dd-1750eb773991" />

</tr>
</tbody>
</table>

### 5.5 Consistency cross-checks K1 to K6

| **Check** | **Rule \[R7\]**                                                                                     | **UC-01**         | **UC-07**      |
|-----------|-----------------------------------------------------------------------------------------------------|-------------------|----------------|
| K1        | Every non-trivial use-case step has a scenario row; trivial ones do not                             | Pass after D3     | Pass           |
| K2        | Every item supplied or shown has a home in an object's responsibility                               | Pass after D1, D9 | Pass after D4  |
| K3        | Every subject and receiver is in the object list, and every listed object is used                   | Pass after D5     | Pass           |
| K4        | One row, one message; message numbers equal step numbers                                            | Pass (19 = 19)    | Pass (11 = 11) |
| K5        | Activation ends when the object finishes; returns dashed and unnumbered; no message above its cause | Pass after D6     | Pass           |
| K6        | No technology in object or message names; outside services stay outside                             | Pass              | Pass after D7  |

**Defect log**

| **\#** | **Check** | **Who disagreed**             | **What disagreed**                                                                            | **Decision**                                                 |
|--------|-----------|-------------------------------|-----------------------------------------------------------------------------------------------|--------------------------------------------------------------|
| D1     | K2        | Use case ↔ domain model       | UC-01 (5) lets the customer type a note; no concept held it.                                  | Added note to CartLine and OrderLine.                        |
| D2     | K2        | Use case ↔ domain model       | UC-03 2a asks for a cancel reason; nowhere to keep it.                                        | Added StatusChange.reason.                                   |
| D3     | K1        | Use case ↔ table              | First table had a row for step (4), which only shows data TableMenu already holds.            | Step (4) marked trivial; row removed and rows renumbered.    |
| D4     | K2        | Use case ↔ object list        | The receipt shows a gateway reference; no inside object kept it.                              | Added gatewayReference to Payment.                           |
| D5     | K3        | Object list ↔ table           | "StaffScreen" was listed but never acted upon.                                                | Removed; StaffQueue is the receiver.                         |
| D6     | K5        | Table ↔ diagram               | OrderBook's bar ended at 16, before it returned the order number.                             | Bar extended to the return after 17.                         |
| D7     | K6        | Object list ↔ diagram         | First draft named the gateway "StripeCheckout" and drew a balance on it.                      | Renamed PaymentGateway, marked outside; no balance modelled. |
| D8     | K3        | Diagram ↔ P1 use case diagram | P1 diagram said payment would not be built, but FR-16/17 and UC-07 need it.                   | CR-03 replaced the P1 diagram.                               |
| D9     | K2        | Use case ↔ domain model       | After the interview, UC-01 (2) offers a language and (4) shows allergens; neither had a home. | Added TableSession.language and MenuItem.allergens.          |
| D10    | K2        | Use case ↔ domain model       | UC-03 6a cancels one line, but cancellation lived only on Order.                              | Added OrderLine.cancelled and cancelReason.                  |


# P3 sections owned by Xuan Mai Tran (@keasark)

## 3. The implemented system
### 3.2 Component inventory
<img width="600" height="417" alt="component_inventory_table" src="https://github.com/user-attachments/assets/9c677186-15f7-4ce1-b981-ed1a210f3c96" />

<img width="416" height="452" alt="client_server_diagram" src="https://github.com/user-attachments/assets/4920d96c-c97a-4355-8d4f-af549c2cc73e" />

### 3.3 Deviations from the approved design
<img width="603" height="407" alt="Screenshot 2026-12-06 at 23 10 36" src="https://github.com/user-attachments/assets/157fb32c-5624-4eba-9cdf-417e71381582" />
# QR Code Restaurant Menu & Ordering System (QRMOS)

CS 3354 Software Engineering · Fall 2026 · Team 01 · Section 003
Repository: https://github.com/mrzetoon/team-01-QRRestaurantOrder

Diners scan the QR code on their table, browse the menu in English or Spanish, build one cart
shared by everyone at the table, and send the order to the staff queue. Servers confirm it, the
kitchen moves it through Preparing and Ready, and the table pays on a hosted payment page.

## Run it from a clean clone

Prerequisite: **Node.js 22.5 or newer** (uses the built-in `node:sqlite`; nothing else to install).
Check with `node --version`.

```bash
git clone https://github.com/mrzetoon/team-01-QRRestaurantOrder.git
cd team-01-QRRestaurantOrder
npm install
npm run seed            # creates ./data/qrmos.db: demo menu, 6 tables, accounts "manager" and "server1"
npm start               # http://localhost:3000
```

`npm run seed` prints a generated password for each account once. To choose them yourself:

```bash
SEED_MANAGER_PASSWORD='choose-one' SEED_STAFF_PASSWORD='choose-another' npm run seed -- --reset
```
(Windows PowerShell: `$env:SEED_MANAGER_PASSWORD='choose-one'; $env:SEED_STAFF_PASSWORD='choose-another'; npm run seed -- --reset`)

`npm start` prints the staff, manager and table links. Open a table link on a phone or in a
narrow browser window to order; open `/staff` on another window and log in as `server1`.

**Phones on the same Wi-Fi:** start with `BASE_URL=http://<your-laptop-ip>:3000 npm start` so the
QR codes on the manager page point at your laptop instead of `localhost`.

| Setting (environment variable) | Default | Meaning |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `BASE_URL` | `http://localhost:<PORT>` | Address encoded in QR codes and payment return links |
| `DB_FILE` | `./data/qrmos.db` | SQLite database file (git-ignored) |
| `PAYMENT_WEBHOOK_SECRET` | random per run | Shared secret for the payment gateway's signed results |
| `SEED_MANAGER_PASSWORD`, `SEED_STAFF_PASSWORD` | generated | Used only by `npm run seed` |

No password, key or secret is stored in this repository.

## Tests and measurements

```bash
npm test          # 49 tests (48 pass, 1 marked TODO = known defect K1)
npm run coverage  # same suite with line/branch coverage of src/
npm run mutation  # Stryker mutation testing of the six server modules (about 20 minutes)
npm run perf      # QR-01 benchmark: 20 tables x 5 rounds = 100 orders, push vs 1-s polling
```

## Layout

```
src/            server (one Node.js process, ADR-01)
  access/       C3 Access Control      logins, sessions, roles
  menu/         C4 Menu Manager        items, options, availability, Spanish text, allergens
  tables/       C5 Table & QR Manager  tables, links, QR images
  orders/       C6 Order Manager       shared cart, orders, statuses, checks, bills
  live/         C7 Live Update Hub     WebSocket push + 1-s polling fallback
  payment/      C8 Payment Adapter     hosted checkout + signed webhook; sandbox gateway
  data/         C9 Data Store          SQLite schema, demo seed data
  app.js        wiring and HTTP routes;  server.js  entry point
public/         browser apps: customer/ (C1), staff/ and manager/ (C2), shared/
tests/          unit/, api/, acceptance/, live/ (node:test), helpers/
perf/           QR-01 benchmark and its results
scripts/        seed.js
docs/           p1/, p2/, p3/ documents; elicitation/, meetings/, ai-log.md
spikes/         spike-01-live-orders (P2)
```

## Team

| Member | GitHub | P3 ownership |
|---|---|---|
| Mohmmad Abuzetoon | @mrzetoon | app wiring, C5 tables, seed, manager page and tests, README, P3 §0–1, §6–7, release |
| Rafay Alvi | @MuhammadAlvi03 | C1 customer web app, customer acceptance tests, P3 §2 |
| Eshitasri Punuganti | @peshi24 | C2 staff web app, staff acceptance tests, P3 §5 traceability |
| Xuan Mai Tran | @keasark | C4 menu, C6 order manager and their unit tests, P3 §3.2–3.3 |
| Isaiah Bueno-Hernandez | @buenoisaiah006-bit | C3 access, C8 payment, C9 schema and their tests, mutation set-up, test evidence, P3 §4 |
| Len Isherwood | @ApePerson | C7 live hub (server and client), live tests, QR-01 benchmark |
