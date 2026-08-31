# IRCTC E-Ticketing System — Distributed Systems Project

A production-grade distributed train ticket booking system demonstrating microservices architecture, event-driven design, concurrency control with ACID compliance, and full DevOps pipeline.

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      Nginx / ALB                             │
│                  (Rate Limiting + LB)                        │
└──────────────┬──────────────────────────┬───────────────────┘
               │                          │
    ┌──────────▼──────────┐    ┌──────────▼──────────┐
    │   Gateway (SSR)     │    │   API Direct Access  │
    │   Express + EJS     │    │                      │
    │   Port 3000         │    │                      │
    └──────────┬──────────┘    └──────────────────────┘
               │
    ┌──────────▼───────────────────────────────────────┐
    │              Microservices                        │
    │                                                   │
    │  ┌─────────┐ ┌──────────┐ ┌─────────┐ ┌────────┐│
    │  │  Auth   │ │  Train   │ │ Booking │ │Payment ││
    │  │ Node.js │ │  Django  │ │ Node.js │ │Node.js ││
    │  │  :3001  │ │  :8001   │ │  :3002  │ │ :3003  ││
    │  └────┬────┘ └────┬─────┘ └────┬────┘ └───┬────┘│
    │       │           │            │           │      │
    │  ┌────▼────┐ ┌────▼─────┐ ┌───▼───────────▼────┐│
    │  │auth_db  │ │train_db  │ │   booking_db        ││
    │  │ (PG)   │ │  (PG)    │ │    (PG)             ││
    │  └─────────┘ └──────────┘ └─────────────────────┘│
    │                                                   │
    │  ┌────────────────────────────────────────┐      │
    │  │  Redis (Cache + Pub/Sub + Seat Counter)│      │
    │  └────────────────────────────────────────┘      │
    │                                                   │
    │  ┌──────────────┐                                │
    │  │ Notification │  (subscribes to events)        │
    │  │   Node.js    │                                │
    │  │    :3004     │                                │
    │  └──────────────┘                                │
    └──────────────────────────────────────────────────┘
```

## 📋 Distributed System Concepts

| Concept | Implementation |
|:--------|:--------------|
| Microservices | 5 independently deployable services |
| Event-Driven Architecture | Redis Pub/Sub (booking→payment→notification) |
| REST API | All client-facing endpoints |
| JSON-RPC | Internal service-to-service calls (booking→train) |
| Concurrency Control | Redis DECR + PostgreSQL advisory locks |
| ACID Compliance | PG transactions for payments/bookings |
| Database per Service | Separate DBs for auth, train, booking |
| API Gateway | Nginx reverse proxy + rate limiting |
| Circuit Breaker | RPC client with retry + exponential backoff |
| Idempotency | Booking & payment deduplication |
| CQRS | Redis cache for reads, PG for writes |
| Horizontal Scaling | K8s HPA, stateless services |

## 🚀 Quick Start (Docker)

```bash
cp .env.example .env
docker-compose up --build
# Access: http://localhost:3000
```

## 🖥️ Local Development (WSL)

See the detailed setup guide in the walkthrough document.

## 🧪 Load Testing

```bash
cd simulation
pip install -r requirements.txt
python simulate_peak.py --users 100
```

## 📂 Project Structure

```
irctc/
├── gateway/               # Express SSR + Nginx config
├── auth-service/          # Node.js — User authentication
├── train-service/         # Django — Train schedules & search
├── booking-service/       # Node.js — Core booking engine
├── payment-service/       # Node.js — Payment processing
├── notification-service/  # Node.js — Event-driven notifications
├── simulation/            # Python — Load testing scripts
├── infra/
│   ├── terraform/         # AWS IaC (VPC, EC2, ALB, RDS)
│   ├── k8s/               # Kubernetes manifests
│   └── scripts/           # Deploy & setup scripts
├── .github/workflows/     # CI/CD pipelines
├── docker-compose.yml     # Local orchestration
└── README.md
```

## 🛠️ Tech Stack

- **Backend**: Node.js/Express, Django/DRF
- **Database**: PostgreSQL 16
- **Cache/Events**: Redis 7
- **Frontend**: EJS (Server-Side Rendering)
- **Containers**: Docker, Docker Compose
- **Orchestration**: Kubernetes (HPA, Ingress)
- **IaC**: Terraform (AWS)
- **CI/CD**: GitHub Actions
- **Cloud**: AWS (EC2, ALB, RDS, ECR)
