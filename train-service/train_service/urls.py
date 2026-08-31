"""train_service URL Configuration"""
from django.contrib import admin
from django.urls import path, include

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/trains/', include('trains.urls')),
    path('rpc/', include('trains.rpc_urls')),
    path('health/', lambda request: __import__('django.http', fromlist=['JsonResponse']).JsonResponse({'status': 'ok', 'service': 'train-service'})),
]
