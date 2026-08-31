from django.contrib import admin
from .models import Station, Train, Schedule, TrainClass


@admin.register(Station)
class StationAdmin(admin.ModelAdmin):
    list_display = ['code', 'name', 'city', 'state', 'is_active']
    search_fields = ['code', 'name', 'city']
    list_filter = ['state', 'is_active']


class ScheduleInline(admin.TabularInline):
    model = Schedule
    extra = 0
    ordering = ['stop_number']


class TrainClassInline(admin.TabularInline):
    model = TrainClass
    extra = 0


@admin.register(Train)
class TrainAdmin(admin.ModelAdmin):
    list_display = ['train_number', 'name', 'train_type', 'source_station', 'destination_station']
    search_fields = ['train_number', 'name']
    list_filter = ['train_type', 'is_active']
    inlines = [TrainClassInline, ScheduleInline]


@admin.register(Schedule)
class ScheduleAdmin(admin.ModelAdmin):
    list_display = ['train', 'stop_number', 'station', 'arrival_time', 'departure_time', 'distance_km']
    list_filter = ['train']
    ordering = ['train', 'stop_number']


@admin.register(TrainClass)
class TrainClassAdmin(admin.ModelAdmin):
    list_display = ['train', 'class_type', 'total_seats', 'fare_per_km', 'is_active']
    list_filter = ['class_type', 'is_active']
