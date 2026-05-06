# 🛠️ IronCopilot

**IronCopilot** is a specialized [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server designed for commercial kitchen equipment and HVAC technicians. It transforms fragmented technical data—manuals, repair history, parts catalogs, and equipment specs—into an intelligent, searchable knowledge base for AI agents like Claude.

[![MCP Server](https://img.shields.io/badge/MCP-Server-blue.svg)](https://modelcontextprotocol.io/)
[![License: ISC](https://img.shields.io/badge/License-ISC-blue.svg)](https://opensource.org/licenses/ISC)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)

---

## 🚀 Overview

IronCopilot bridges the gap between field technicians and complex technical documentation. By leveraging Retrieval-Augmented Generation (RAG) and vector search, it allows technicians to query service manuals, lookup parts compatibility, and analyze repair history through a natural language interface.

### Key Capabilities

- **📚 Technical RAG:** Instant semantic search across thousands of pages of service manuals, bulletins, and wiring diagrams.
- **🔧 Repair Intelligence:** Log and query past repairs to identify recurring issues and proven solutions.
- **🧩 Parts & Cross-Reference:** Manage a comprehensive parts catalog with verified alternates and compatibility data.
- **📋 Equipment Registry:** Track the installed base, including serial numbers, warranty status, and service history.
- **❄️ Technical Specs:** Instant access to refrigerant PT charts, electrical ratings, and factory performance specs.

---

## 🏗️ Architecture

IronCopilot is built on a modern stack optimized for performance and semantic depth.

```mermaid
graph TD
    User([User/Technician]) -->|Natural Language| Claude[Claude / MCP Client]
    Claude -->|MCP Protocol| IronCopilot[IronCopilot Server]
    
    subgraph "IronCopilot Core"
        IronCopilot --> Tools[18+ Specialized Tools]
        Tools --> Logic[Business Logic & RAG]
    end
    
    Logic --> DB[(PostgreSQL + pgvector)]
    Logic --> OpenAI[OpenAI Embeddings]
    
    subgraph "Knowledge Base"
        DB --- Manuals[Technical Manuals]
        DB --- Repairs[Repair History]
        DB --- Parts[Parts Catalog]
        DB --- Specs[Equipment Specs]
    end
```

### Ingestion Pipeline

When a manual is uploaded, it undergoes an automated enrichment process:

```mermaid
sequenceDiagram
    participant Tech as Technician
    participant Web as Upload UI
    participant Server as IronCopilot
    participant OpenAI as OpenAI API
    participant DB as Postgres (pgvector)

    Tech->>Web: Uploads PDF Manual
    Web->>Server: POST /upload
    Server->>Server: Parse & Extract Text
    Server->>Server: Chunk Content
    Server->>OpenAI: Generate Embeddings (text-embedding-3-small)
    OpenAI-->>Server: 1536d Vectors
    Server->>DB: Store Chunks + Vectors
    Server-->>Tech: Manual Indexed & Searchable
```

---

## 🛠️ Toolset (18 Tools)

IronCopilot exposes a rich set of tools to the MCP client:

### Technical Documents
- `search_technical_docs`: Semantic search across all indexed PDFs.
- `get_document`: Retrieve full text and metadata for a specific document.

### Repair & Diagnostics
- `search_repair_history`: Find past repairs by symptom or equipment type.
- `log_repair`: Record new service actions with automatic semantic indexing.
- `search_diagnostics`: Lookup guided troubleshooting procedures.

### Parts & Equipment
- `search_parts`: Find parts by number, description, or model fit.
- `add_cross_reference`: Link OEM and aftermarket equivalent parts.
- `register_equipment`: Add new assets to the customer's installed base.

### Specifications
- `lookup_refrigerant`: Get PT charts, safety groups, and EPA regulations.
- `lookup_equipment_specs`: Access factory electrical, gas, and refrigeration data.

---

## 🚦 Getting Started

### Prerequisites

- **Node.js**: v20+
- **PostgreSQL**: v16+ with `pgvector` extension.
- **OpenAI API Key**: For generating embeddings.

### Installation

1. **Clone and Install:**
   ```bash
   git clone https://github.com/kaydenraquel-crypto/IronCopilot.git
   cd IronCopilot
   npm install
   ```

2. **Configure Environment:**
   Copy `.env.example` to `.env` and fill in your credentials:
   ```env
   DATABASE_URL=postgresql://user:password@localhost:5432/ironcopilot
   OPENAI_API_KEY=sk-...
   PORT=3000
   ```

3. **Database Setup:**
   ```bash
   npx prisma migrate deploy
   ```

4. **Run the Server:**
   ```bash
   # Development
   npm run dev
   
   # Production
   npm run build
   npm start
   ```

---

## 🔌 Connection Endpoints

| Endpoint | Protocol | Best Used For |
|----------|----------|---------------|
| `POST /mcp` | Streamable HTTP | [Claude.ai](https://claude.ai) integration |
| `GET /sse` | Server-Sent Events | [Claude Desktop](https://modelcontextprotocol.io/docs/concepts/transports#sse) and custom clients |
| `GET /upload` | Web UI | Manual PDF ingestion |
| `GET /health` | JSON | Uptime monitoring and health checks |

---

## 🛡️ License

© 2026 **Colorado Commercial Repairs LLC**. All Rights Reserved.

---

Developed by **Colorado Commercial Repairs LLC**
