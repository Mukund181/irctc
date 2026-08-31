"""REST API URL routes for trains app."""
from django.urls import path
from . import views

urlpatterns = [
    path('search/', views.TrainSearchView.as_view(), name='train-search'),
    path('stations/', views.StationListView.as_view(), name='station-list'),
    path('stations/<str:code>/', views.StationDetailView.as_view(), name='station-detail'),
    path('<uuid:pk>/', views.TrainDetailView.as_view(), name='train-detail'),
    path('<uuid:pk>/schedule/', views.TrainScheduleView.as_view(), name='train-schedule'),
]
