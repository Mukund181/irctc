"""RPC URL route — single endpoint for all RPC calls."""
from django.urls import path
from .rpc import rpc_endpoint

urlpatterns = [
    path('', rpc_endpoint, name='rpc-endpoint'),
]
