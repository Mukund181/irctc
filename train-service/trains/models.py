"""
Train Service — Domain Models

Object Model:
  Station → Train → Schedule (per-stop times)
                  → TrainClass (seat types & fares)
"""
import uuid
from django.db import models
from django.core.validators import MinValueValidator


class Station(models.Model):
    """Railway station master data."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.CharField(max_length=10, unique=True, db_index=True,
                            help_text="Station code e.g. NDLS, BCT")
    name = models.CharField(max_length=200)
    city = models.CharField(max_length=100)
    state = models.CharField(max_length=100)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['code']

    def __str__(self):
        return f"{self.code} - {self.name}"


class Train(models.Model):
    """Train master data."""
    TRAIN_TYPES = [
        ('EXP', 'Express'),
        ('SF', 'Superfast'),
        ('RAJ', 'Rajdhani'),
        ('SHTB', 'Shatabdi'),
        ('DUR', 'Duronto'),
        ('MAIL', 'Mail'),
        ('LOCAL', 'Local'),
    ]

    DAYS_CHOICES = [
        ('MON', 'Monday'),
        ('TUE', 'Tuesday'),
        ('WED', 'Wednesday'),
        ('THU', 'Thursday'),
        ('FRI', 'Friday'),
        ('SAT', 'Saturday'),
        ('SUN', 'Sunday'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    train_number = models.CharField(max_length=10, unique=True, db_index=True)
    name = models.CharField(max_length=200)
    train_type = models.CharField(max_length=5, choices=TRAIN_TYPES, default='EXP')
    source_station = models.ForeignKey(
        Station, on_delete=models.PROTECT, related_name='departing_trains'
    )
    destination_station = models.ForeignKey(
        Station, on_delete=models.PROTECT, related_name='arriving_trains'
    )
    # JSON list of day codes, e.g. ["MON","WED","FRI"]
    running_days = models.JSONField(default=list, help_text="Days the train runs")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['train_number']

    def __str__(self):
        return f"{self.train_number} - {self.name}"

    def runs_on_day(self, day_name: str) -> bool:
        """Check if train runs on given day (MON, TUE, etc.)."""
        return day_name.upper()[:3] in self.running_days


class Schedule(models.Model):
    """Per-stop schedule for a train route."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    train = models.ForeignKey(Train, on_delete=models.CASCADE, related_name='schedules')
    station = models.ForeignKey(Station, on_delete=models.PROTECT, related_name='schedules')
    stop_number = models.PositiveIntegerField(
        help_text="Sequential stop number (1 = origin)"
    )
    arrival_time = models.TimeField(null=True, blank=True,
                                    help_text="Null for origin station")
    departure_time = models.TimeField(null=True, blank=True,
                                      help_text="Null for destination station")
    day_offset = models.PositiveIntegerField(
        default=0,
        help_text="Day offset from journey start (0=same day, 1=next day)"
    )
    distance_km = models.PositiveIntegerField(
        default=0,
        help_text="Distance from origin in km"
    )
    platform = models.CharField(max_length=5, blank=True, default='')
    halt_minutes = models.PositiveIntegerField(default=2)

    class Meta:
        ordering = ['train', 'stop_number']
        unique_together = [['train', 'stop_number'], ['train', 'station']]

    def __str__(self):
        return f"{self.train.train_number} Stop#{self.stop_number} @ {self.station.code}"


class TrainClass(models.Model):
    """Seat class configuration for a train."""
    CLASS_TYPES = [
        ('SL', 'Sleeper'),
        ('3A', 'AC 3-Tier'),
        ('2A', 'AC 2-Tier'),
        ('1A', 'AC First Class'),
        ('CC', 'Chair Car'),
        ('2S', 'Second Sitting'),
        ('EC', 'Executive Chair Car'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    train = models.ForeignKey(Train, on_delete=models.CASCADE, related_name='classes')
    class_type = models.CharField(max_length=3, choices=CLASS_TYPES)
    total_seats = models.PositiveIntegerField(
        validators=[MinValueValidator(1)],
        help_text="Total seats available per journey"
    )
    fare_per_km = models.DecimalField(
        max_digits=6, decimal_places=2,
        validators=[MinValueValidator(0.01)],
        help_text="Base fare per kilometer in INR"
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        unique_together = ['train', 'class_type']
        ordering = ['train', 'class_type']

    def __str__(self):
        return f"{self.train.train_number} - {self.class_type} ({self.total_seats} seats)"

    def calculate_fare(self, distance_km: int) -> float:
        """Calculate fare based on distance."""
        return round(float(self.fare_per_km) * distance_km, 2)
