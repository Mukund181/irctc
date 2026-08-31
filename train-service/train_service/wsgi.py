"""
WSGI config for train_service project.
"""
import os
from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'train_service.settings')
application = get_wsgi_application()
