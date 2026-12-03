# Походження записів

Fixtures — збережені публічні відповіді для відтворюваної демонстрації. Вони не підтверджують поточне місце контейнера, доступність сервісу чи дозвіл на комерційне використання. URL, capture time і пояснення запису зберігаються у JSON. Нижче наведено походження за метаданими fixtures, без нового звернення до перевізників.

| Запис | Джерело та спосіб отримання | Дата запису |
| --- | --- | --- |
| [yangming.json](fixtures/yangming.json) | [Yang Ming public JSON](https://www.yangming.com/api/CargoTracking/GetTracking?paramTrackNo=FFAU1287557&paramTrackPosition=SEARCH&paramRefNo=), GET для FFAU1287557 | 2026-12-02 |
| [yangming-html.json](fixtures/yangming-html.json) | [Yang Ming tracking](https://www.yangming.com/en/ebusiness/tracking/cargo_tracking), відрендерені браузером таблиці для FFAU1287557; звичайний GET не повертає цю хронологію | 2026-12-02 |
| [one.json](fixtures/one.json) | [ONE tracking](https://ecomm.one-line.com/one-ecom/manage-shipment/cargo-tracking), публічний tracking API для BMOU1468641; точний endpoint у fixture | 2026-12-02 |
| [thpa.json](fixtures/thpa.json) | [ThPA container tracking](https://webportal.thpa.gr/ctreport/container/track), read-only POST для TCKU7986020; номер із [публічного звіту](https://webportal.thpa.gr/ctreport/inspections/status) | 2026-12-02 |

Метадані перевірено локально 2026-12-03. У ThPA CSRF-token cookie-consent замінено на `[REDACTED]`; tracking-рядки збережено. HTML Yang Ming доступний лише як recorded source. Мутації format 2 створюються локально функцією mutate у [src/sources.ts](src/sources.ts), а не перевізником.

Час без явної часової зони лишається локальним із timeZone:null. Рядки без дати та підсумок INVOICE ISSUED не є датованими tracking-подіями. Назви оглядів ThPA не доводять їх завершення. Поля судна, рейсу, порту та місця беруться лише з payload; історична подія не доводить поточного перебування на борту. Правила й перевірки: [src/model.ts](src/model.ts), [src/sources.ts](src/sources.ts), [CONTRACT.md](CONTRACT.md).