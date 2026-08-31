"""
Seed command — populates the database with realistic Indian Railway data.

Creates:
  - 35 major stations
  - 20 trains across popular routes
  - Full schedules with stop times
  - Multiple classes per train with realistic fares

Usage: python manage.py seed_trains [--clear]
"""
import datetime
from django.core.management.base import BaseCommand
from trains.models import Station, Train, Schedule, TrainClass


# ── Station Data ──────────────────────────────────────────────
STATIONS = [
    ('NDLS', 'New Delhi', 'New Delhi', 'Delhi'),
    ('BCT', 'Mumbai Central', 'Mumbai', 'Maharashtra'),
    ('CSMT', 'Chhatrapati Shivaji Maharaj Terminus', 'Mumbai', 'Maharashtra'),
    ('HWH', 'Howrah Junction', 'Kolkata', 'West Bengal'),
    ('MAS', 'Chennai Central', 'Chennai', 'Tamil Nadu'),
    ('SBC', 'KSR Bengaluru', 'Bengaluru', 'Karnataka'),
    ('ADI', 'Ahmedabad Junction', 'Ahmedabad', 'Gujarat'),
    ('JP', 'Jaipur Junction', 'Jaipur', 'Rajasthan'),
    ('LKO', 'Lucknow Charbagh', 'Lucknow', 'Uttar Pradesh'),
    ('PNBE', 'Patna Junction', 'Patna', 'Bihar'),
    ('BPL', 'Bhopal Junction', 'Bhopal', 'Madhya Pradesh'),
    ('NGP', 'Nagpur Junction', 'Nagpur', 'Maharashtra'),
    ('BBS', 'Bhubaneswar', 'Bhubaneswar', 'Odisha'),
    ('GHY', 'Guwahati', 'Guwahati', 'Assam'),
    ('TVC', 'Thiruvananthapuram Central', 'Thiruvananthapuram', 'Kerala'),
    ('HYB', 'Hyderabad Deccan', 'Hyderabad', 'Telangana'),
    ('PUNE', 'Pune Junction', 'Pune', 'Maharashtra'),
    ('CDG', 'Chandigarh Junction', 'Chandigarh', 'Chandigarh'),
    ('AGC', 'Agra Cantt', 'Agra', 'Uttar Pradesh'),
    ('CNB', 'Kanpur Central', 'Kanpur', 'Uttar Pradesh'),
    ('ALD', 'Prayagraj Junction', 'Prayagraj', 'Uttar Pradesh'),
    ('DDN', 'Dehradun', 'Dehradun', 'Uttarakhand'),
    ('UDZ', 'Udaipur City', 'Udaipur', 'Rajasthan'),
    ('VSKP', 'Visakhapatnam', 'Visakhapatnam', 'Andhra Pradesh'),
    ('RNC', 'Ranchi Junction', 'Ranchi', 'Jharkhand'),
    ('GKP', 'Gorakhpur Junction', 'Gorakhpur', 'Uttar Pradesh'),
    ('JAT', 'Jammu Tawi', 'Jammu', 'Jammu & Kashmir'),
    ('KGP', 'Kharagpur Junction', 'Kharagpur', 'West Bengal'),
    ('BZA', 'Vijayawada Junction', 'Vijayawada', 'Andhra Pradesh'),
    ('SC', 'Secunderabad Junction', 'Hyderabad', 'Telangana'),
    ('BRC', 'Vadodara Junction', 'Vadodara', 'Gujarat'),
    ('RTM', 'Ratlam Junction', 'Ratlam', 'Madhya Pradesh'),
    ('KOTA', 'Kota Junction', 'Kota', 'Rajasthan'),
    ('GWL', 'Gwalior Junction', 'Gwalior', 'Madhya Pradesh'),
    ('JHS', 'VGL Jhansi Junction', 'Jhansi', 'Uttar Pradesh'),
]


# ── Train Data ────────────────────────────────────────────────
TRAINS = [
    {
        'number': '12951', 'name': 'Mumbai Rajdhani Express', 'type': 'RAJ',
        'source': 'BCT', 'dest': 'NDLS',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('1A', 24, 0.65), ('2A', 52, 0.51), ('3A', 200, 0.36)],
        'stops': [
            ('BCT', None, '17:00', 0, 0, 0),
            ('BRC', '20:55', '21:00', 0, 392, 5),
            ('RTM', '23:35', '23:40', 0, 555, 5),
            ('KOTA', '01:30', '01:35', 1, 740, 5),
            ('NDLS', '08:35', None, 1, 1384, 0),
        ],
    },
    {
        'number': '12952', 'name': 'Mumbai Rajdhani Express (Return)', 'type': 'RAJ',
        'source': 'NDLS', 'dest': 'BCT',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('1A', 24, 0.65), ('2A', 52, 0.51), ('3A', 200, 0.36)],
        'stops': [
            ('NDLS', None, '16:55', 0, 0, 0),
            ('KOTA', '23:20', '23:25', 0, 644, 5),
            ('RTM', '01:15', '01:20', 1, 829, 5),
            ('BRC', '03:55', '04:00', 1, 992, 5),
            ('BCT', '08:15', None, 1, 1384, 0),
        ],
    },
    {
        'number': '12301', 'name': 'Howrah Rajdhani Express', 'type': 'RAJ',
        'source': 'HWH', 'dest': 'NDLS',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('1A', 30, 0.62), ('2A', 60, 0.48), ('3A', 250, 0.35)],
        'stops': [
            ('HWH', None, '16:55', 0, 0, 0),
            ('PNBE', '23:45', '23:55', 0, 533, 10),
            ('CNB', '04:28', '04:30', 1, 989, 2),
            ('NDLS', '09:55', None, 1, 1447, 0),
        ],
    },
    {
        'number': '12302', 'name': 'Howrah Rajdhani Express (Return)', 'type': 'RAJ',
        'source': 'NDLS', 'dest': 'HWH',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('1A', 30, 0.62), ('2A', 60, 0.48), ('3A', 250, 0.35)],
        'stops': [
            ('NDLS', None, '16:50', 0, 0, 0),
            ('CNB', '22:00', '22:02', 0, 458, 2),
            ('PNBE', '02:05', '02:15', 1, 914, 10),
            ('HWH', '09:45', None, 1, 1447, 0),
        ],
    },
    {
        'number': '12001', 'name': 'Bhopal Shatabdi Express', 'type': 'SHTB',
        'source': 'NDLS', 'dest': 'BPL',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        'classes': [('CC', 120, 0.50), ('EC', 40, 0.80)],
        'stops': [
            ('NDLS', None, '06:15', 0, 0, 0),
            ('AGC', '08:12', '08:15', 0, 195, 3),
            ('GWL', '09:35', '09:37', 0, 310, 2),
            ('JHS', '11:00', '11:02', 0, 414, 2),
            ('BPL', '14:15', None, 0, 701, 0),
        ],
    },
    {
        'number': '12002', 'name': 'Bhopal Shatabdi Express (Return)', 'type': 'SHTB',
        'source': 'BPL', 'dest': 'NDLS',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
        'classes': [('CC', 120, 0.50), ('EC', 40, 0.80)],
        'stops': [
            ('BPL', None, '15:30', 0, 0, 0),
            ('JHS', '18:25', '18:27', 0, 287, 2),
            ('GWL', '19:50', '19:52', 0, 391, 2),
            ('AGC', '21:15', '21:18', 0, 506, 3),
            ('NDLS', '23:15', None, 0, 701, 0),
        ],
    },
    {
        'number': '12259', 'name': 'Sealdah Duronto Express', 'type': 'DUR',
        'source': 'NDLS', 'dest': 'HWH',
        'days': ['MON', 'WED', 'SAT'],
        'classes': [('1A', 20, 0.55), ('2A', 48, 0.42), ('3A', 180, 0.32), ('SL', 400, 0.18)],
        'stops': [
            ('NDLS', None, '20:30', 0, 0, 0),
            ('CNB', '01:15', '01:17', 1, 458, 2),
            ('HWH', '10:50', None, 1, 1447, 0),
        ],
    },
    {
        'number': '12903', 'name': 'Golden Temple Mail', 'type': 'SF',
        'source': 'BCT', 'dest': 'NDLS',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('2A', 48, 0.45), ('3A', 160, 0.30), ('SL', 500, 0.15)],
        'stops': [
            ('BCT', None, '21:30', 0, 0, 0),
            ('BRC', '01:45', '01:50', 1, 392, 5),
            ('RTM', '04:25', '04:30', 1, 555, 5),
            ('KOTA', '06:40', '06:45', 1, 740, 5),
            ('AGC', '12:50', '12:55', 1, 1100, 5),
            ('NDLS', '17:00', None, 1, 1384, 0),
        ],
    },
    {
        'number': '12621', 'name': 'Tamil Nadu Express', 'type': 'SF',
        'source': 'NDLS', 'dest': 'MAS',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('2A', 52, 0.35), ('3A', 200, 0.25), ('SL', 600, 0.12)],
        'stops': [
            ('NDLS', None, '22:30', 0, 0, 0),
            ('AGC', '01:07', '01:12', 1, 195, 5),
            ('CNB', '05:35', '05:40', 1, 458, 5),
            ('ALD', '07:45', '07:50', 1, 634, 5),
            ('NGP', '17:10', '17:25', 1, 1093, 15),
            ('BZA', '03:20', '03:30', 2, 1669, 10),
            ('MAS', '07:10', None, 2, 2182, 0),
        ],
    },
    {
        'number': '12627', 'name': 'Karnataka Express', 'type': 'SF',
        'source': 'NDLS', 'dest': 'SBC',
        'days': ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
        'classes': [('1A', 18, 0.37), ('2A', 48, 0.30), ('3A', 180, 0.22), ('SL', 500, 0.10)],
        'stops': [
            ('NDLS', None, '21:20', 0, 0, 0),
            ('AGC', '23:58', '00:03', 1, 195, 5),
            ('BPL', '08:15', '08:25', 1, 701, 10),
            ('NGP', '16:00', '16:10', 1, 1093, 10),
            ('SC', '01:15', '01:30', 2, 1660, 15),
            ('SBC', '11:00', None, 2, 2444, 0),
        ],
    },
]


class Command(BaseCommand):
    help = 'Seed database with realistic Indian Railway train data'

    def add_arguments(self, parser):
        parser.add_argument(
            '--clear', action='store_true',
            help='Clear existing data before seeding'
        )

    def handle(self, *args, **options):
        if options['clear']:
            self.stdout.write('Clearing existing data...')
            Schedule.objects.all().delete()
            TrainClass.objects.all().delete()
            Train.objects.all().delete()
            Station.objects.all().delete()

        self.stdout.write(self.style.NOTICE('Seeding stations...'))
        station_map = {}
        for code, name, city, state in STATIONS:
            station, created = Station.objects.get_or_create(
                code=code,
                defaults={'name': name, 'city': city, 'state': state}
            )
            station_map[code] = station
            status = 'Created' if created else 'Exists'
            self.stdout.write(f'  {status}: {code} - {name}')

        self.stdout.write(self.style.NOTICE(f'\nSeeding {len(TRAINS)} trains...'))
        for train_data in TRAINS:
            source = station_map.get(train_data['source'])
            dest = station_map.get(train_data['dest'])

            if not source or not dest:
                self.stdout.write(self.style.ERROR(f"  Missing source/dest station for {train_data['number']}"))
                continue

            train, created = Train.objects.get_or_create(
                train_number=train_data['number'],
                defaults={
                    'name': train_data['name'],
                    'train_type': train_data['type'],
                    'source_station': source,
                    'destination_station': dest,
                    'running_days': train_data['days'],
                }
            )

            status_text = 'Created' if created else 'Exists'
            self.stdout.write(f'  {status_text}: {train_data["number"]} - {train_data["name"]}')

            # Create or update classes
            for class_type, seats, fare in train_data['classes']:
                TrainClass.objects.get_or_create(
                    train=train,
                    class_type=class_type,
                    defaults={
                        'total_seats': seats,
                        'fare_per_km': fare,
                    }
                )

            # Create or update schedule
            for i, (code, arr, dep, day_off, dist, halt) in enumerate(train_data['stops'], 1):
                arr_time = datetime.time.fromisoformat(arr) if arr else None
                dep_time = datetime.time.fromisoformat(dep) if dep else None

                station = station_map.get(code)
                if not station:
                    # Auto create fallback station
                    station, _ = Station.objects.get_or_create(
                        code=code,
                        defaults={'name': code, 'city': code, 'state': 'India'}
                    )
                    station_map[code] = station

                Schedule.objects.get_or_create(
                    train=train,
                    station=station,
                    defaults={
                        'stop_number': i,
                        'arrival_time': arr_time,
                        'departure_time': dep_time,
                        'day_offset': day_off,
                        'distance_km': dist,
                        'halt_minutes': halt,
                    }
                )

        total_stations = Station.objects.count()
        total_trains = Train.objects.count()
        total_classes = TrainClass.objects.count()
        total_schedules = Schedule.objects.count()

        self.stdout.write(self.style.SUCCESS(
            f'\n✓ Seeding complete!'
            f'\n  Stations:  {total_stations}'
            f'\n  Trains:    {total_trains}'
            f'\n  Classes:   {total_classes}'
            f'\n  Schedules: {total_schedules}'
        ))
