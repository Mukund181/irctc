output "alb_dns" {
  description = "ALB DNS name (access the application here)"
  value       = aws_lb.irctc.dns_name
}

output "ec2_instance_1_ip" {
  description = "EC2 Instance 1 (Gateway + Auth) public IP"
  value       = aws_instance.service_1.public_ip
}

output "ec2_instance_2_ip" {
  description = "EC2 Instance 2 (Train + Booking) public IP"
  value       = aws_instance.service_2.public_ip
}

output "ec2_instance_3_ip" {
  description = "EC2 Instance 3 (Payment + Notification) public IP"
  value       = aws_instance.service_3.public_ip
}

output "rds_endpoint" {
  description = "RDS PostgreSQL endpoint"
  value       = aws_db_instance.postgres.endpoint
}

output "ecr_repositories" {
  description = "ECR repository URLs"
  value       = { for k, v in aws_ecr_repository.services : k => v.repository_url }
}

output "ec2_instance_1_private_ip" {
  description = "EC2 Instance 1 private IP"
  value       = aws_instance.service_1.private_ip
}

output "ec2_instance_2_private_ip" {
  description = "EC2 Instance 2 private IP"
  value       = aws_instance.service_2.private_ip
}

output "ec2_instance_3_private_ip" {
  description = "EC2 Instance 3 private IP"
  value       = aws_instance.service_3.private_ip
}

output "private_key_pem" {
  description = "Generated SSH Private Key"
  value       = tls_private_key.ssh.private_key_pem
  sensitive   = true
}
