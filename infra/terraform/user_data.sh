#!/bin/bash
# EC2 User Data — Installs Docker and Docker Compose on Ubuntu
set -e

# Update system
apt-get update -y
apt-get upgrade -y

# Install Docker
curl -fsSL https://get.docker.com | sh
usermod -aG docker ubuntu

# Install Docker Compose
curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
chmod +x /usr/local/bin/docker-compose

# Install AWS CLI
apt-get install -y awscli

# Create app directory
mkdir -p /home/ubuntu/irctc
chown ubuntu:ubuntu /home/ubuntu/irctc

# Tag instance role
echo "${node_role}" > /home/ubuntu/node_role.txt

echo "Setup complete! Node role: ${node_role}"
