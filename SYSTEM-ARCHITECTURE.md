# System Architecture

The IT Help Desk is a same-origin web application: Express serves both the browser UI and its JSON API from one Node.js service.

Current deployment: [IT Help Desk on Render](https://it-help-desk-c854.onrender.com/).

```mermaid
flowchart LR
  subgraph People["People"]
    Staff["Office staff"]
    IT["IT technician / IT head"]
  end

  subgraph Browser["Browser"]
    Pages["HTML pages"]
    Shared["ES modules<br/>shared API and layout helpers"]
    UIAssets["Tailwind CSS<br/>Chart.js"]
    Pages --> Shared
    Pages --> UIAssets
  end

  subgraph Render["Render Node.js web service"]
    Proxy["HTTPS reverse proxy"]
    Express["Express app<br/>Helmet · JSON · cookies · request logging"]
    Static["Static asset server<br/>public/"]
    Router["REST API router<br/>/api/*"]
    Guards["Route middleware<br/>JWT authentication · roles · validation · rate limit"]

    subgraph AppServices["Application services"]
      TicketService["ticketService<br/>workflow · history · SLA timestamps"]
      UserService["userService<br/>accounts · password hashing"]
      ReportService["reportService<br/>dashboard · overdue · CSV"]
      TimeSla["SLA and time utilities"]
    end

    Monitor["Overdue monitor<br/>periodic SLA scan"]
    Notifier["EventEmitter notifier"]
    Console["Startup event listeners<br/>console logs"]

    subgraph Persistence["Persistence"]
      SqlJs["sql.js<br/>in-process SQLite database"]
      DbFile["SQLite file<br/>DB_PATH"]
    end

    Proxy --> Express
    Express --> Static
    Express --> Router
    Router --> Guards
    Guards --> TicketService
    Guards --> UserService
    Guards --> ReportService
    TicketService --> SqlJs
    UserService --> SqlJs
    ReportService --> SqlJs
    Guards -->|load active user| SqlJs
    TicketService --> TimeSla
    ReportService --> TimeSla
    Monitor --> ReportService
    Monitor -->|record newly missed targets| TicketService
    TicketService --> Notifier
    Monitor --> Notifier
    Notifier --> Console
    SqlJs -->|atomic file save after writes| DbFile
  end

  Staff --> Pages
  IT --> Pages
  Static -->|HTML · CSS · JavaScript| Pages
  Shared -->|same-origin /api requests<br/>HTTP-only JWT cookie or bearer token| Proxy
```

## Request and data flow

1. `server.js` loads configuration, opens the database, seeds initial demo or admin data if needed, starts the overdue monitor, and listens on the configured port.
2. Express serves the UI from `public/`. Browser modules call `/api/*` on the same origin.
3. API routes apply request validation, authentication, rate limiting, and role checks as appropriate. Ticket creation is staff-only; technicians and the IT head manage submitted tickets.
4. Services apply workflow and SLA rules, read or update the SQLite database, and return JSON for the UI.
5. The overdue monitor periodically finds newly breached SLA targets, adds a history entry, and emits an event. Current event listeners log to the server console; no email or SMS provider is configured.

## Deployment and persistence notes

- The app is deployed as a Render Node.js web service; the same Express process serves static files and the API.
- `sql.js` keeps the SQLite database in process memory and atomically writes changes to the file configured by `DB_PATH`. The default path is `data/helpdesk.db`.
- For durable data on Render, configure `DB_PATH` to a mounted persistent disk. Run a single application instance: this app does not coordinate its in-memory database across multiple instances.
- The notifier is an in-process event bus, not a durable message queue.

