variable "aws_region" {
  description = "AWS region"
  default     = "ap-south-1"
}

variable "aws_access_key" {
  description = "AWS IAM access key ID"
  type        = string
  sensitive   = true
}

variable "aws_secret_key" {
  description = "AWS IAM secret access key"
  type        = string
  sensitive   = true
}

variable "instance_type" {
  description = "EC2 instance type (Free Tier eligible)"
  default     = "t3.micro"
}

variable "ami_id" {
  description = "Ubuntu 22.04 AMI ID for ap-south-1"
  default     = "ami-0c55b159cbfafe1f0"
}

variable "key_pair_name" {
  description = "EC2 key pair name for SSH"
  type        = string
  default     = "irctc-tf-generated-key"
}

variable "ssh_cidr" {
  description = "CIDR block allowed for SSH (your IP)"
  default     = "0.0.0.0/0"
}

variable "db_instance_class" {
  description = "RDS instance class"
  default     = "db.t3.micro"
}

variable "db_username" {
  description = "Database master username"
  default     = "irctc_admin"
}

variable "db_password" {
  description = "Database master password"
  type        = string
  sensitive   = true
}
