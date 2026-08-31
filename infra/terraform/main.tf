# ══════════════════════════════════════════════════════════
# IRCTC Infrastructure — Terraform Main Configuration
# AWS EC2 + ALB + RDS + VPC for microservices deployment
# ══════════════════════════════════════════════════════════

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region     = var.aws_region
  access_key = var.aws_access_key
  secret_key = var.aws_secret_key
}

# ── Dynamic AMI Lookup (Ubuntu 22.04 LTS) ───────────────

data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

# ── VPC ────────────────────────────────────────────────

resource "aws_vpc" "irctc" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = { Name = "irctc-vpc" }
}

resource "aws_internet_gateway" "igw" {
  vpc_id = aws_vpc.irctc.id
  tags   = { Name = "irctc-igw" }
}

resource "aws_subnet" "public_1" {
  vpc_id                  = aws_vpc.irctc.id
  cidr_block              = "10.0.1.0/24"
  availability_zone       = "${var.aws_region}a"
  map_public_ip_on_launch = true
  tags                    = { Name = "irctc-public-1" }
}

resource "aws_subnet" "public_2" {
  vpc_id                  = aws_vpc.irctc.id
  cidr_block              = "10.0.2.0/24"
  availability_zone       = "${var.aws_region}b"
  map_public_ip_on_launch = true
  tags                    = { Name = "irctc-public-2" }
}

resource "aws_subnet" "private_1" {
  vpc_id            = aws_vpc.irctc.id
  cidr_block        = "10.0.10.0/24"
  availability_zone = "${var.aws_region}a"
  tags              = { Name = "irctc-private-1" }
}

resource "aws_subnet" "private_2" {
  vpc_id            = aws_vpc.irctc.id
  cidr_block        = "10.0.11.0/24"
  availability_zone = "${var.aws_region}b"
  tags              = { Name = "irctc-private-2" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.irctc.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.igw.id
  }
  tags = { Name = "irctc-public-rt" }
}

resource "aws_route_table_association" "public_1" {
  subnet_id      = aws_subnet.public_1.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "public_2" {
  subnet_id      = aws_subnet.public_2.id
  route_table_id = aws_route_table.public.id
}

# ── Security Groups ───────────────────────────────────

resource "aws_security_group" "alb" {
  name_prefix = "irctc-alb-"
  vpc_id      = aws_vpc.irctc.id

  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "irctc-alb-sg" }
}

resource "aws_security_group" "ec2" {
  name_prefix = "irctc-ec2-"
  vpc_id      = aws_vpc.irctc.id

  # SSH
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_cidr]
  }

  # Allow traffic from ALB
  ingress {
    from_port       = 3000
    to_port         = 3004
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  ingress {
    from_port       = 8001
    to_port         = 8001
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  # Allow inter-service communication within VPC
  ingress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["10.0.0.0/16"]
    self        = true
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "irctc-ec2-sg" }
}

resource "aws_security_group" "rds" {
  name_prefix = "irctc-rds-"
  vpc_id      = aws_vpc.irctc.id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.ec2.id]
  }

  tags = { Name = "irctc-rds-sg" }
}

# ── SSH Key Pair (Auto-Generated) ─────────────────────

resource "tls_private_key" "ssh" {
  algorithm = "RSA"
  rsa_bits  = 4096
}

resource "aws_key_pair" "irctc" {
  key_name   = var.key_pair_name
  public_key = tls_private_key.ssh.public_key_openssh
}

# ── EC2 Instances ─────────────────────────────────────

resource "aws_instance" "service_1" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  key_name               = aws_key_pair.irctc.key_name
  subnet_id              = aws_subnet.public_1.id
  vpc_security_group_ids = [aws_security_group.ec2.id]

  user_data = templatefile("${path.module}/user_data.sh", {
    node_role = "gateway-auth"
  })

  tags = { Name = "irctc-instance-1-gateway-auth" }
}

resource "aws_instance" "service_2" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  key_name               = aws_key_pair.irctc.key_name
  subnet_id              = aws_subnet.public_1.id
  vpc_security_group_ids = [aws_security_group.ec2.id]

  user_data = templatefile("${path.module}/user_data.sh", {
    node_role = "train-booking"
  })

  tags = { Name = "irctc-instance-2-train-booking" }
}

resource "aws_instance" "service_3" {
  ami                    = data.aws_ami.ubuntu.id
  instance_type          = var.instance_type
  key_name               = aws_key_pair.irctc.key_name
  subnet_id              = aws_subnet.public_2.id
  vpc_security_group_ids = [aws_security_group.ec2.id]

  user_data = templatefile("${path.module}/user_data.sh", {
    node_role = "payment-notification"
  })

  tags = { Name = "irctc-instance-3-payment-notification" }
}

# ── Application Load Balancer ─────────────────────────

resource "aws_lb" "irctc" {
  name               = "irctc-alb"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = [aws_subnet.public_1.id, aws_subnet.public_2.id]

  tags = { Name = "irctc-alb" }
}

resource "aws_lb_target_group" "gateway" {
  name     = "irctc-gateway-tg"
  port     = 3000
  protocol = "HTTP"
  vpc_id   = aws_vpc.irctc.id

  health_check {
    path                = "/health"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 30
  }
}

resource "aws_lb_target_group_attachment" "gateway" {
  target_group_arn = aws_lb_target_group.gateway.arn
  target_id        = aws_instance.service_1.id
  port             = 3000
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.irctc.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.gateway.arn
  }
}

# ── RDS PostgreSQL ────────────────────────────────────

resource "aws_db_subnet_group" "irctc" {
  name       = "irctc-db-subnet"
  subnet_ids = [aws_subnet.private_1.id, aws_subnet.private_2.id]
  tags       = { Name = "irctc-db-subnet" }
}

resource "aws_db_instance" "postgres" {
  identifier           = "irctc-postgres"
  engine               = "postgres"
  engine_version       = "16"
  instance_class       = var.db_instance_class
  allocated_storage    = 20
  storage_type         = "gp3"
  db_name              = "irctc"
  username             = var.db_username
  password             = var.db_password
  db_subnet_group_name = aws_db_subnet_group.irctc.name
  vpc_security_group_ids = [aws_security_group.rds.id]
  skip_final_snapshot  = true
  multi_az             = false

  tags = { Name = "irctc-postgres" }
}

# ── ECR Repositories ─────────────────────────────────

resource "aws_ecr_repository" "services" {
  for_each = toset([
    "irctc-auth-service",
    "irctc-train-service",
    "irctc-booking-service",
    "irctc-payment-service",
    "irctc-notification-service",
    "irctc-gateway",
  ])

  name                 = each.key
  image_tag_mutability = "MUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }
}
