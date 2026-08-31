FROM python:3.11-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc libpq-dev && \
    rm -rf /var/lib/apt/lists/*

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy project
COPY . .

# Collect static files
RUN python manage.py collectstatic --noinput 2>/dev/null || true

EXPOSE 8001

# Run migrations, seed data, then start gunicorn
CMD ["sh", "-c", "python manage.py migrate --noinput && python manage.py seed_trains && gunicorn train_service.wsgi:application --bind 0.0.0.0:8001 --workers 3 --timeout 120"]
