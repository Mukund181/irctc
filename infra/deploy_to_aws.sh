#!/bin/bash
# ══════════════════════════════════════════════════════════
# IRCTC AWS Fast Container Restart & Gateway Sync
# ══════════════════════════════════════════════════════════
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$SCRIPT_DIR/.."
KEY_FILE="$HOME/.ssh/irctc-keypair.pem"

cd "$SCRIPT_DIR/terraform"

echo "═══════════════════════════════════════════════════════"
echo "  ⚡ Updating Gateway API Proxies on AWS EC2 Cluster"
echo "═══════════════════════════════════════════════════════"

EC2_1_IP=$(terraform output -raw ec2_instance_1_ip 2>/dev/null || echo "")
EC2_2_IP=$(terraform output -raw ec2_instance_2_ip 2>/dev/null || echo "")
EC2_3_IP=$(terraform output -raw ec2_instance_3_ip 2>/dev/null || echo "")
EC2_1_PRIV_IP=$(terraform output -raw ec2_instance_1_private_ip 2>/dev/null || echo "$EC2_1_IP")
EC2_2_PRIV_IP=$(terraform output -raw ec2_instance_2_private_ip 2>/dev/null || echo "$EC2_2_IP")
EC2_3_PRIV_IP=$(terraform output -raw ec2_instance_3_private_ip 2>/dev/null || echo "$EC2_3_IP")
RDS_RAW=$(terraform output -raw rds_endpoint 2>/dev/null || echo "")
RDS_HOST=$(echo "$RDS_RAW" | cut -d':' -f1)
ALB_DNS=$(terraform output -raw alb_dns 2>/dev/null || echo "")

SSH_OPTS="-o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i $KEY_FILE"

# 1. Update Node 1: Gateway & Auth Service
echo "  ▶ Updating Gateway + Auth on Node 1 ($EC2_1_IP / $EC2_1_PRIV_IP)..."
ssh $SSH_OPTS ubuntu@$EC2_1_IP "mkdir -p ~/app"
rsync -avz -e "ssh $SSH_OPTS" --exclude='node_modules' "$PROJECT_ROOT/auth-service/" ubuntu@$EC2_1_IP:~/app/auth-service/
rsync -avz -e "ssh $SSH_OPTS" --exclude='node_modules' "$PROJECT_ROOT/gateway/" ubuntu@$EC2_1_IP:~/app/gateway/

ssh $SSH_OPTS ubuntu@$EC2_1_IP "
  docker stop gateway auth-service redis 2>/dev/null || true
  docker rm gateway auth-service redis 2>/dev/null || true
  docker run -d --name redis -p 6379:6379 redis:7-alpine 2>/dev/null || true

  cd ~/app/auth-service
  docker build -t irctc-auth .
  docker run -d --name auth-service -p 3001:3001 \
    -e PORT=3001 -e POSTGRES_HOST=$RDS_HOST -e POSTGRES_USER=irctc_admin -e POSTGRES_PASSWORD=irctc_secret_2026 -e POSTGRES_DB=irctc_db \
    -e JWT_SECRET=super-secret-jwt-key-change-in-production \
    irctc-auth

  cd ~/app/gateway
  docker build -t irctc-gw .
  docker run -d --name gateway -p 3000:3000 \
    -e PORT=3000 -e AUTH_SERVICE_URL=http://$EC2_1_PRIV_IP:3001 -e TRAIN_SERVICE_URL=http://$EC2_2_PRIV_IP:8001 -e BOOKING_SERVICE_URL=http://$EC2_2_PRIV_IP:3002 -e PAYMENT_SERVICE_URL=http://$EC2_3_PRIV_IP:3003 \
    -e REDIS_URL=redis://localhost:6379 -e SESSION_SECRET=irctc-session-secret \
    irctc-gw
"

# 2. Update Node 2: Train & Booking Service
echo "  ▶ Updating Train + Booking on Node 2 ($EC2_2_IP / $EC2_2_PRIV_IP)..."
ssh $SSH_OPTS ubuntu@$EC2_2_IP "mkdir -p ~/app"
rsync -avz -e "ssh $SSH_OPTS" --exclude='node_modules' --exclude='venv' "$PROJECT_ROOT/booking-service/" ubuntu@$EC2_2_IP:~/app/booking-service/

ssh $SSH_OPTS ubuntu@$EC2_2_IP "
  docker stop booking-service train-service redis 2>/dev/null || true
  docker rm booking-service train-service redis 2>/dev/null || true
  docker run -d --name redis -p 6379:6379 redis:7-alpine 2>/dev/null || true

  docker run -d --name train-service -p 8001:8001 \
    -e DJANGO_SECRET_KEY=django-prod-key -e DJANGO_DEBUG=True -e DJANGO_ALLOWED_HOSTS='*' \
    -e POSTGRES_HOST=$RDS_HOST -e POSTGRES_USER=irctc_admin -e POSTGRES_PASSWORD=irctc_secret_2026 -e POSTGRES_DB=irctc_db \
    -e REDIS_URL=redis://localhost:6379 \
    irctc-train

  cd ~/app/booking-service
  docker build -t irctc-booking .
  docker run -d --name booking-service -p 3002:3002 \
    -e PORT=3002 -e POSTGRES_HOST=$RDS_HOST -e POSTGRES_USER=irctc_admin -e POSTGRES_PASSWORD=irctc_secret_2026 -e POSTGRES_DB=irctc_db \
    -e REDIS_URL=redis://localhost:6379 -e TRAIN_SERVICE_URL=http://$EC2_2_PRIV_IP:8001 -e PAYMENT_SERVICE_URL=http://$EC2_3_PRIV_IP:3003 \
    -e JWT_SECRET=super-secret-jwt-key-change-in-production \
    irctc-booking

  docker exec train-service python manage.py migrate --noinput 2>/dev/null || true
  docker exec train-service python manage.py seed_trains --clear 2>/dev/null || true
"

# 3. Update Node 3: Payment & Notification Service
echo "  ▶ Updating Payment + Notification on Node 3 ($EC2_3_IP / $EC2_3_PRIV_IP)..."
ssh $SSH_OPTS ubuntu@$EC2_3_IP "mkdir -p ~/app"
rsync -avz -e "ssh $SSH_OPTS" --exclude='node_modules' "$PROJECT_ROOT/payment-service/" ubuntu@$EC2_3_IP:~/app/payment-service/

ssh $SSH_OPTS ubuntu@$EC2_3_IP "
  docker stop payment-service notification-service redis 2>/dev/null || true
  docker rm payment-service notification-service redis 2>/dev/null || true
  docker run -d --name redis -p 6379:6379 redis:7-alpine 2>/dev/null || true

  cd ~/app/payment-service
  docker build -t irctc-payment .
  docker run -d --name payment-service -p 3003:3003 \
    -e PORT=3003 -e POSTGRES_HOST=$RDS_HOST -e POSTGRES_USER=irctc_admin -e POSTGRES_PASSWORD=irctc_secret_2026 -e POSTGRES_DB=irctc_db \
    -e REDIS_URL=redis://localhost:6379 -e AUTH_SERVICE_URL=http://$EC2_1_PRIV_IP:3001 -e INTERNAL_SECRET=irctc-internal-secret \
    irctc-payment

  docker run -d --name notification-service -p 3004:3004 \
    -e PORT=3004 -e REDIS_URL=redis://localhost:6379 \
    irctc-notif
"

echo ""
echo "═══════════════════════════════════════════════════════"
echo "  ⚡ API PROXY UPDATE COMPLETE!"
echo "  App URL:             http://$ALB_DNS"
echo "  Admin Dashboard:     http://$ALB_DNS/admin"
echo "═══════════════════════════════════════════════════════"
