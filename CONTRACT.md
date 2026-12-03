# Контракт v1

Питання про можливості («що ти вмієш», «які запити MCP», «що можна спитати») отримують назви й описи з поточного `tools/list`, аргументи з `inputSchema` та до трьох прикладів із `fixtures/examples.json` для вибраного джерела. Tracking не запускається, номер контейнера не потрібний. Однаковий виклик (назва + аргументи незалежно від порядку ключів) виконується один раз за запит; повтор використовує кеш без додаткових `steps` або SSE-подій. Дати у відповіді — українські, без ISO, секунд і мілісекунд; відомі часові зони можна переводити в київський час із позначкою, невідомі не домислюються. Сирі результати у `steps` не змінюються.

Backend `http://127.0.0.1:4317`; loopback, same-origin, JSON. Помилки `{error:string}`. POST вимагає application/json. UI на `/`; навчання вмикається на тій самій сторінці. `GET /guide` (також `/guide/`) повертає HTML із переходом на `/?learn=1`. Навчальний режим не виконує API-дій автоматично.

| Метод | Шлях | Вхід → результат |
| --- | --- | --- |
| GET | `/api/provider` | `{provider:"codex"|"claude"|"custom"|"none",available:boolean,label:string}`; активний CLI провайдер |
| POST | `/api/ask` | `{messages?,question?,provider?,model?,sourceId?,stream?,allowAnthropicQuota?}` → JSON `{answer,steps,provider}` або SSE; деталі нижче |
| GET | `/api/sources` | Масив `id,url,container,formatVersion,capturedAt,mode,health,activeVersion?,proposalId?,jobId?,lastError?` |
| POST | `/api/build` | `{sourceId}` для запису або `{url,container}` для нового HTTPS джерела → 202 `{jobId}` |
| GET | `/api/jobs/:id` | `id,sourceId,kind,status,attempt,error?,proposalId?`; queued/running/succeeded/failed |
| GET | `/api/connectors/:id` | Повний стан, sample, versions із кодом, activeVersion, health |
| POST | `/api/sources/:id/format` | `{version:1|2}`; локальна мутація збереженого payload |
| POST | `/api/sources/:id/refresh` | Один живий GET; замінює запис. HTML Yang Ming тут не підтримується |
| GET | `/api/monitor/settings` | `{intervalSeconds,choices:[5,10,15,30,60,120,180,300]}` |
| POST | `/api/monitor/settings` | `{intervalSeconds:number}` із choices; зберігає у state та переплановує серверний monitor від моменту зміни; неприпустиме значення → 409 |
| GET | `/api/live/carriers` | Масив `{id,label,example}`: Yang Ming, ONE, ThPA (термінал) |
| POST | `/api/track/live` | `{sourceId,container}` → `{ok:true,sourceId,container,version,mode:"live",sourceUrl,capturedAt,events}` або `{ok:false,sourceId,code,message}` |
| POST | `/api/monitor` | Перевірка запису активним parser; автоматичний repair |
| GET | `/api/proposals/:id` | `id,sourceId,baseVersion,code,diagnosis,diff,tests,fixtures,validation,status` |
| POST | `/api/proposals/:id/approve` | `{reviewer:string}` → approved version; перевірка payload/hash/baseVersion; stale → 409 |
| POST | `/api/proposals/:id/reject` | `{reviewer:string}`; блокування автоматичних повторів до явного build |
| POST | `/api/connectors/:id/rollback` | `{version:string,reviewer:string}`; раніше approved version після перевірки сумісності |
| GET | `/api/track?sourceId=yangming&container=FFAU1287557` | `{sourceId,version,mode,sourceUrl,capturedAt,events}`; несправний parser → 503 |
| GET | `/api/events` | SSE; replay `Last-Event-ID` або `?after=ID`; останні 1000 подій |
| POST | `/mcp` | MCP Streamable HTTP через офіційний SDK |

Новий URL викликається один раз; зареєстрований URL використовує запис. Нове отримання — явний refresh. Автоматичного polling зовнішніх сайтів немає: monitor перевіряє записи з налаштованим інтервалом 5–300 секунд (за замовчуванням 15 с). Вибір спільний для сторінок, зберігається у state та переживає рестарт. Результати мають `mode:recorded` і фактичний `capturedAt`. Generic URL підтримує raw JSON/HTML; довільні JS-форми не заповнюються. Логін/CAPTCHA/challenge не обходяться; redirects і private IP відхиляються.

SSE: `id: <sequence>`, `event: stage`, `data: {id,time,type,sourceId?,jobId?,...}`. Типи: `build.started`, `repair.started`, `agent.attempt`, `agent.failed`, `tests.passed`, `proposal.ready`, `job.failed`, `monitor.healthy`, `monitor.broken`, `source.changed`, `source.refreshed`, `proposal.approved`, `proposal.rejected`, `connector.rolled_back`, `monitor.settings_changed` (без sourceId, з `intervalSeconds`). Heartbeat 15 с. Після рестарту replay ID починається заново; UI перечитує sources/jobs. Audit зберігається у state.

MCP tools: `list_sources`, `connector_health` (`sourceId`), `track_container` та інструменти нижче. Approve через MCP відсутній. Stdio adapter: `node src/mcp-stdio.ts`, backend уже працює. Tool errors: `isError:true`.

| Інструмент | Аргументи | Що підтверджують дані |
| --- | --- | --- |
| `get_eta` | `sourceId, container` | Подія TRANSPORT/ARRI та її ACT або EST; фактичне прибуття не називається прогнозом. Попередній прихід в інше місце не скасовує наступний прогноз. Це не гарантія кінцевої точки перевезення. |
| `get_route` | `sourceId, container` | Видимі точки DEPA/ARRI/LOAD/DISC із подіями-доказами. Явні POL/POD/TS та деталі місця зберігаються; повний маршрут не обіцяється. DISC → LOAD у тому самому місці — лише можлива перевалка. |
| `get_vessel` | `sourceId, container` | Судно, рейс і подія-доказ; історичне завантаження не доводить поточного перебування на борту. Відрізняє відсутні в payload поля від пропусків старого парсера. |
| `check_delay` | `sourceId, container` | Однозначні пари EST/ACT того самого типу/коду в тому самому місці. Різниця й вердикт лише за явними offset або однаковими відомими зонами (для останніх — різниця локального годинника, без корекції DST). Невідомі зони чи неоднозначні повторні заходи не порівнюються. |
| `list_events` | `sourceId, container, eventType?, from?, to?, pastDays?` | Тип SHIPMENT/TRANSPORT/EQUIPMENT; `from/to` — календарні YYYY-MM-DD, включно. `pastDays:7` — сьогодні та попередні шість днів за датою UTC; фільтруються дати подій як у джерелі. Не можна поєднувати `pastDays` із `from/to`. |
| `compare_containers` | `sourceId, containers:[number1,number2]` | Два різні номери в одному джерелі: останні ACT та прибуття поруч. Порядок лише для однакового місця, ACT/ACT або EST/EST і порівнюваного часу. Відсутній запис показується окремо, не підміняється іншим контейнером. |
| `watch_container` | `sourceId, container` | Демо-підписка в пам’яті, ідемпотентна для джерела й контейнера. Монітор порівнює нові нормалізовані події з уже баченими; SSE `/api/events` надсилає `event: stage` із `type:"watch.new_event",watchId,sourceId,container,event,mode:"recorded"`. |

`track_container` і похідні інструменти виконують live lookup через схвалений парсер для Yang Ming, ONE та ThPA. HTTP і stdio використовують однаковий `Engine.trackForChat` (`GET /api/track/chat`). Кеш у пам’яті — 3 хвилини, ключ містить джерело, номер і версію парсера; одночасні однакові запити об’єднуються. Запити контейнерів послідовні з паузою 1,5 с; невдалі відповіді кешуються на 15 с. Fallback до запису дозволений лише для того самого номера; повертає `fallbackReason`. Результат містить `mode:live|recorded`, `fetchedAt`, `capturedAt`, URL і версію. `cached:true` не змінює часу отримання. REST `/api/track` і демо-monitor продовжують читати запис.

Події мають необов’язкові `vessel:string`, `voyage:string`, `portRole:POL|POD|TS`. `TS` — явно названий Transshipment Port / T/S Port, а не припущення за географією. Відсутні значення пропускаються; назви й номери беруться з payload, без перенесення судна між подіями. Yang Ming: `tsMode`/`vesselVoyage`; ONE: `vessel`/`edhVessel`, роль порту з явно зазначеного опису події. Нові build перевіряють ці поля незалежним oracle. Старі approved parsers залишаються валідними, але для витягування полів їх потрібно перебудувати та схвалити. `availability` позначає наявність даних у payload; пропуск парсера не означає «джерело цього не дає».

Необов’язкові `locationName`, `countryName`, `locationCode`, `facilityName`, `description` — непорожні рядки до 500 символів. Для ONE це відповідно `location.locationName`, `location.countryName`, `location.code`, `yard.yardName`; значення зберігаються мовою джерела. `location` нового парсера ONE містить непорожні місто, країну й термінал через ` · `, або код локації, або `UNKNOWN`, якщо нічого не передано. Відсутність yard не стирає місто/країну; країна не вгадується за кодом чи назвою термінала.

ThPA зберігає оригінальний текст Description у `description` кожної датованої події. UI/чат перекладають SAMPLING як «Відбір проб», CUSTOMS SAMPLING як «Митний відбір проб», WEIGHING як «Зважування»; невідомі назви зберігаються. Огляди залишаються `OTHER/UNKNOWN`: назва не підтверджує завершення. Рядки без дати пропускаються, INVOICE ISSUED не є подією. Нові build ONE/ThPA додатково звіряють деталі всіх датованих рядків із поточним raw; монітор і читання старих approved parsers не вимагають нових полів.

`GET /api/sources` також повертає `liveSupported:boolean` та `liveReason?:string`; ці поля доступні в MCP-каталозі. `yangming-html` — лише запис: прямий GET сторінки не містить контейнерної таблиці. Live refresh прихований, причина показана в UI й поясненні bulk; джерело відсутнє в live-селекторі. Для живого Yang Ming слід обирати JSON. Прямий live-запит HTML повертає `unsupported` з причиною без звернення до перевізника. Чат може прочитати лише відповідний збережений номер, із позначкою recorded/fallback.

`watch_container` демонструє ідею webhook через SSE, без зовнішнього callback і без опитування перевізника. Потрібна зміна збереженого запису та успішна перевірка монітором. Відомі події не дублюються, підписки зникають після перезапуску. `POST /api/watch {sourceId,container}` використовується stdio-адаптером. Чат реєструє підписку лише на явне прохання стежити.

`GET /api/chat/examples` → `[{sourceId,questions:string[],note}]`: по 7 запитань для Yang Ming/ONE, 4 для ThPA. ThPA не пропонує судно, ETA чи маршрут; приклад затримки прихований для всіх трьох джерел через відсутність порівнюваних EST/ACT із відомими часовими зонами. Інструмент `check_delay` лишається доступним для явних запитів. Стеження пропонується лише для збереженого номера й лишається демо SSE. Номери — з `fixtures/examples.json`. Натискання заповнює поле, не виконує запит.

`/api/ask` підтримує stateless-діалог: UI надсилає історію разом з останнім запитанням. Сервер не зберігає сесії. `messages` має пріоритет над сумісним старим `question`.

```json
{"messages":[{"role":"user","content":"Де контейнер FFAU1287557?"},{"role":"assistant","content":"За записом він виїхав із термінала в Савані."},{"role":"user","content":"А коли він прибуде?"}],"provider":"codex","model":"default","sourceId":"all","stream":true}
```

Поля запиту:
- `messages`: 1–30 повідомлень `{role:"user"|"assistant",content:string}`; останнє — `user`. Непорожній content до 4000 символів, JSON історії до 30000 символів. User-повідомлення може містити `sourceId` (непорожній рядок до 200 символів): UI зберігає обране або фактично використане MCP-джерело для наступних уточнень без номера. Поточний scope має пріоритет; новий номер не успадковує джерело іншого контейнера. Assistant-повідомлення не можуть містити `sourceId`. System/tool-ролі не приймаються. Альтернатива для старого UI — `{question:string}`.
- `provider`: за замовчуванням — автовибір Codex → Claude → none; LLM_PROVIDER або LLM_COMMAND мають пріоритет; `claude` лише разом із `allowAnthropicQuota:true`; `custom` лише за налаштованого LLM_COMMAND. Вибір діє на один запит, не змінює env чи провайдера build/repair. Claude використовує Anthropic quota; сам вибір у меню не запускає CLI.
- `model`: необов'язковий, тільки `default` — модель за замовчуванням відповідного CLI. Інші значення відхиляються; список моделей не вигадується.
- `sourceId`: пропущений або `all` — усі джерела; конкретний ID — лише це джерело. Обмеження застосоване до MCP-каталогу та викликів, не лише до prompt.
- `tool`: необов’язковий `{tool:string,args:object}` для явної slash-команди. Назва та ключі перевіряються за `tools/list`, обов’язкові аргументи мають бути присутні, значення перевіряє MCP. Вибір інструмента через LLM пропускається; відповідь формує обраний провайдер після MCP (один LLM-виклик). Scope та перевірка номерів із user-повідомлень зберігаються. Невідома команда чи неповні аргументи не виконують цільовий інструмент; повертається дружній answer. Некоректна структура `tool` → 409 до SSE. Явний `watch_container` є проханням стежити.
- `stream:true` або `Accept: text/event-stream` — SSE через POST/fetch (не EventSource). Інакше HTTP 200 JSON `{answer,steps,provider}`.

SSE: `Content-Type: text/event-stream; charset=utf-8`, кожний кадр `event: <type>\ndata: <JSON>\n\n`. JSON також має `type`. Послідовність:
1. `thinking`: `{type:"thinking",phase:"discover"|"select"|"answer"}` — статус етапу, не прихований chain-of-thought.
2. `tool_start`: `{type:"tool_start",id:number,tool:string,args:object}` безпосередньо перед MCP-викликом.
3. `tool_end`: `{type:"tool_end",id,tool,args,result}` одразу після MCP-відповіді; `result` — повний сирий CallToolResult із `content` і можливим `isError:true`. `id` починається з 0 для кожного запиту та зіставляє start/end.
4. За transport-помилки замість `tool_end`: `tool_error` із `{type,id,tool,message}`; потім дружня відповідь.
5. `answer`: `{type:"answer",answer:string,steps:[{tool,args,result}],provider:string}` — завершений текст одним кадром. Наявний CLI transport читає фінальне JSON-повідомлення; посимвольний стримінг не імітується.
6. `done`: `{type:"done"}` і закриття потоку. Коментар heartbeat `: heartbeat` кожні 15 с не є подією.

Перед відкриттям потоку неправильні messages/provider/model, Claude без opt-in чи неправильний тип scope дають HTTP 409 `{error}`. Відсутній номер, невідоме джерело, MCP/LLM-помилка дають дружній `answer` та вже зібрані steps (JSON 200 або SSE answer + done). При відключенні клієнта поточний CLI-виклик може завершуватися до timeout; історія й результат не зберігаються для повторного підключення.

Сервер створює реальний MCP SDK client до власного `/mcp`, виконує `tools/list`, потім `list_sources`, дає LLM обрати один інструмент з аргументами, викликає його через MCP та формує відповідь лише за результатом. До двох LLM-викликів, без retries, до 180 с кожний. Уточнення можуть посилатися на номер із попередніх user-повідомлень; історія assistant не є джерелом фактів. Перелік джерел/health можна запитати без номера контейнера. `steps` містить виконані `tools/call`, включно з `list_sources`; протокольний `tools/list` не входить у steps. Записи позначені recorded і capturedAt; ETA не вигадується. Build/repair/approve через чат недоступні.

`GET /api/chat/options` → `{defaultProvider:"codex"|"claude"|"custom"|"none",providers:[{id,label,optIn,quotaNotice?,models:[{id:"default",label:"CLI default"}]}],tools:[...MCP tool definitions including inputSchema and Ukrainian title],sources:[...same objects as /api/sources],defaultSourceId:"all"}`. Codex і Claude показані як підтримувані CLI, custom — лише якщо налаштований; endpoint не запускає CLI й не перевіряє авторизацію чи квоту. Для Claude `optIn:true`, `quotaNotice:"uses Anthropic quota"`. UI має запитувати згоду й передавати allowAnthropicQuota лише після неї. Наявність запису провайдера не гарантує встановлення CLI/входу; помилка запуску обробляється дружнім answer. MCP tools читаються через справжній MCP client, sources — зі стану Engine на кожний GET: нові конектори з'являються автоматично, включно з їхнім актуальним health/activeVersion; несхвалені теж видимі з відповідним статусом. Перечитуйте options після додавання/схвалення конектора або відкриття селектора.

`AskProvider.complete(prompt)` використовує спільний CLI transport із `Provider.generate`; custom CLI має повертати JSON вибору `{tool,args}` або відповіді `{answer}`.

Подія: `{container,shipmentId:null,eventType,eventCode,eventTime,timeZone,classifier,location,receivedTime,sourceId}`. Типи SHIPMENT/TRANSPORT/EQUIPMENT; classifier ACT/EST/PLN/UNKNOWN; коди CONF, GTIN, LOAD, DEPA, DISC, ARRI, GTOT, OTHER. `receivedTime` — UTC timestamp отримання payload. `eventTime` зберігає локальний час без Z, якщо зону не вказано; `timeZone:null`. Shipment ID не вигадується. Модель у дусі DCSA, не повна реалізація стандарту.

Build теж потребує approve. Під час repair activeVersion не змінюється. До 3 LLM-спроб/job; після вичерпання новий build лише явно. Один job на джерело; загальна послідовна LLM-черга. Кожен parser call: окремий процес, VM timeout 800 мс, process timeout 2.5 с, V8 heap 48 MB. Стан — атомарна заміна `data/state.json`; незавершені jobs після рестарту failed. Один процес сервера на data directory.

HTTP: 200 успіх; 202 job accepted; 403 Origin/Host; 404 невідомий маршрут/job; 409 відхилена операція/помилка вводу; 415 не JSON; 503 tracking failed; 405 unsupported MCP method. Не всі validation/not-found помилки мають окремі коди.

Вбудовані записи: `yangming` і `yangming-html` → `FFAU1287557`; `one` → `BMOU1468641`. Відсутні записи додаються під час init також до наявного state; існуючі версії не замінюються. Для ONE format 2 перейменовує JSON `data` на `milestones` лише в записі. Oracle перевіряє 8 датованих подій ONE, використовуючи локальний `eventLocalPortDate` без оманливого `Z`, `timeZone:null`; рядки без дати пропускаються.


ThPA: `thpa` → `TCKU7986020`, HTML із публічного read-only POST (provenance у `fixtures/thpa.json` і `SOURCES.md`). GET refresh вимкнено. Oracle перевіряє DISC/ACT та OTHER/UNKNOWN; відсутні location і timezone лишаються UNKNOWN/null. Format 2 змінює структуру локального запису. `DEMO_PORT` задає порт для `npm run demo -- thpa`; state ізольований.

LLM обирається автоматично за наявністю CLI на PATH: Codex, потім Claude. Без CLI сервер працює, /api/provider повертає available:false і повідомлення «встановіть Codex або Claude CLI»; генерація недоступна, читання через раніше схвалені парсери не потребує LLM. Перевірка наявності CLI не перевіряє вхід чи квоту. Codex CLI використовує наявний вхід ChatGPT: non-interactive `exec`, read-only sandbox, ephemeral session, без user config/MCP, shell та web search. `LLM_PROVIDER=claude` вмикає попередній Claude CLI; `LLM_COMMAND`/`LLM_ARGS` мають пріоритет. Контракт Generated `{code,diagnosis,tests}` і перевірки незмінні; timeout 180 с, максимум stdout 500 000 символів.


Живий пошук у «Спробувати самому» виконується лише явно, схваленим активним парсером. Yang Ming — існуючий GET із введеним номером; ONE — публічний read-only POST search для booking, потім GET cop-events; ThPA — відомий read-only POST із номером (див. SOURCES.md). Усі використовують `fetchPublic`: HTTPS, заборона private IP/redirects, timeout 20 с на запит і ліміт 300 KB. HTML-варіант Yang Ming не дублюється в переліку перевізників. Живий запит не змінює запис, jobs, proposal чи версію та не запускає LLM. Oracle фіксованої хронології застосовується до записів; для live — sandbox та structural/semantic validation з перевіркою введеного номера.

Очікувані результати live-пошуку повертаються HTTP 200: `no_parser`, `parser_pending`, `invalid_container`, `unsupported`, `not_found`, `blocked`, `unavailable`, `parser_incompatible`; `message` — короткий український текст без stack trace. Помилка не підміняється записаними даними. Номер нормалізується до uppercase, формат — 4 літери та 7 цифр. Приклади з fixtures: Yang Ming `FFAU1287557`, ONE `BMOU1468641`, ThPA `TCKU7986020`; наявність подій з часом може змінитися. Картка показує початкову/кінцеву точки отриманих подій, останнє відоме фактичне місце, останню подію та ETA лише з ARRI/EST; ARRI/ACT позначається фактом, відсутній прогноз не вигадується. Це не GPS і не гарантований кінцевий пункт маршруту.



`GET /api/logs` — окремий SSE для системної консолі: `session` → `{runId}`, `log` → `{id,time,level,category,message,detail}`. Level: debug/info/warn/error; category: http/fetch/parser/llm/tests/monitor/approval/mcp/engine. Останні 1000 записів лише у пам’яті процесу; `Last-Event-ID: <runId>:<id>` відновлює потік, інший runId повертає весь доступний буфер. Heartbeat 15 с; повільний клієнт від’єднується, якщо черга перевищує 1000 записів. Журнал містить метадані й тривалість реальних операцій, без prompt, payload, headers, stderr та query URL. MCP args — валідовані параметри інструмента; секретні поля редагуються. Очищення в UI локальне; перезапуск сервера очищає журнал. Консоль і чат відкриваються одночасно; пошук, фільтри й копіювання працюють із видимими записами. Прокручування вгору призупиняє стеження, «Наживо» повертає його.

Composer: `/` показує актуальні MCP-інструменти (назва, український `title`, обов’язкові аргументи); ↑/↓ та Enter/Tab вставляють шаблон. Номери підказуються з прикладів для обраного джерела. Формат `/get_eta FFAU1287557` або `/list_events {"sourceId":"yangming","container":"FFAU1287557","pastDays":7}`. `sourceId` береться з селектора або відповідного прикладу; невизначене джерело потрібно обрати. `/help` показує довідку, `/clear` очищає локальний контекст без HTTP-запиту. Метадані відповіді: локальний час надсилання, фактична тривалість запиту у браузері, кількість отриманих `tool_start`, provider та scope; токени API не надає. Статус composer слідує подіям thinking/tool_start/tool_end/done; помилка з’єднання позначається окремо.

«Скинути демо» одного джерела повертає формат 1 та схвалену версію перед останнім переходом 1 → 2 через UI. Її ID зберігається для джерела в localStorage цього браузера й переживає reload та approval ремонту. Якщо такого ID серед версій немає, у форматі 1 береться поточна активна версія; у форматі 2 без збереженого ID — перша схвалена. Діалог показує обрану версію; backend перевіряє сумісність. Це запобігає поверненню legacy-парсера, що втрачає нові поля, після звичайного циклу поломка → ремонт → reset. Глобальне «Почати з нуля» має окрему поведінку нижче.


`POST /api/reset` з JSON `{}` → `{ok:true,backup:"state.backup-<timestamp>-<uuid>.json"}`. Глобально повертає демо до початкових seed-джерел із fixtures: формат 1, health `unbuilt`, без версій, активних парсерів, jobs, proposals, audit, replay та watches; інтервал монітора — 15 с. Додані вручну джерела залишаються в резервній копії. Fixtures та `examples.json` не змінюються. Перед заміною стану поточний `state.json` копіюється у timestamped backup у тому самому data directory; помилка backup скасовує reset. Сервер призупиняє монітор, завершує поточні POST-запити й чергу агента; нові POST під час reset отримують 409. Після скидання SSE `/api/events` та `/api/logs` надсилають `event: reset`, UI перезавантажується, очищає локальні результати, згортає «Спробувати самому» та вимикає навчання (наступне ввімкнення — крок 1). Системний журнал очищається; наступні HTTP-запити створюють нові записи. Підтвердження inline, без імені. Скидання одного джерела використовує reviewer `demo reset`; Approve має початкове ім’я `Demo reviewer`.

Перший запуск додає Yang Ming JSON зі схваленим demo-парсером із `fixtures/approved-parsers.json`: Codex, поточний контракт, oracle та executable tests; format 1, healthy. Це автоматично перевірений bundled approval, не свідчення людського review. Інші джерела — unbuilt. Наявні джерела не перезаписуються. Глобальне «Почати з нуля» лишає всі джерела unbuilt і після перезапуску. `GET /api/runtime` повертає PID і випадковий token detached-запуску для перевірки власника процесу; UI використовує endpoint для виявлення offline.
