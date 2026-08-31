"""
DRF Serializers for Train Service.
"""
from rest_framework import serializers
from .models import Station, Train, Schedule, TrainClass


class StationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Station
        fields = ['id', 'code', 'name', 'city', 'state']


class ScheduleSerializer(serializers.ModelSerializer):
    station = StationSerializer(read_only=True)
    station_code = serializers.CharField(source='station.code', read_only=True)

    class Meta:
        model = Schedule
        fields = [
            'stop_number', 'station', 'station_code',
            'arrival_time', 'departure_time',
            'day_offset', 'distance_km', 'platform', 'halt_minutes'
        ]


class TrainClassSerializer(serializers.ModelSerializer):
    class Meta:
        model = TrainClass
        fields = ['id', 'class_type', 'total_seats', 'fare_per_km', 'is_active']


class TrainListSerializer(serializers.ModelSerializer):
    """Lightweight serializer for search results."""
    source_station = StationSerializer(read_only=True)
    destination_station = StationSerializer(read_only=True)
    classes = TrainClassSerializer(many=True, read_only=True)

    class Meta:
        model = Train
        fields = [
            'id', 'train_number', 'name', 'train_type',
            'source_station', 'destination_station',
            'running_days', 'classes'
        ]


class TrainDetailSerializer(serializers.ModelSerializer):
    """Full serializer with schedule."""
    source_station = StationSerializer(read_only=True)
    destination_station = StationSerializer(read_only=True)
    classes = TrainClassSerializer(many=True, read_only=True)
    schedules = ScheduleSerializer(many=True, read_only=True)

    class Meta:
        model = Train
        fields = [
            'id', 'train_number', 'name', 'train_type',
            'source_station', 'destination_station',
            'running_days', 'classes', 'schedules',
            'is_active', 'created_at'
        ]


class TrainSearchResultSerializer(serializers.Serializer):
    """Custom serializer for search results with computed fields."""
    train = TrainListSerializer()
    departure_time = serializers.TimeField()
    arrival_time = serializers.TimeField()
    departure_day_offset = serializers.IntegerField()
    arrival_day_offset = serializers.IntegerField()
    duration_minutes = serializers.IntegerField()
    distance_km = serializers.IntegerField()
    available_classes = serializers.ListField(child=serializers.DictField())
