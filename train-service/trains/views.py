"""
Train Service — REST API Views.

Endpoints:
  GET /api/trains/search?from=NDLS&to=BCT&date=2026-01-15
  GET /api/trains/<id>/
  GET /api/trains/<id>/schedule/
  GET /api/trains/stations/
  GET /api/trains/stations/<code>/
"""
import datetime
from django.utils.decorators import method_decorator
from django.views.decorators.cache import cache_page
from rest_framework import status, generics
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import Station, Train, Schedule, TrainClass
from .serializers import (
    StationSerializer, TrainDetailSerializer, TrainListSerializer,
    ScheduleSerializer, TrainSearchResultSerializer
)

DAY_MAP = {
    0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU',
    4: 'FRI', 5: 'SAT', 6: 'SUN'
}


class StationListView(generics.ListAPIView):
    """List all active stations. Cached for 5 minutes."""
    serializer_class = StationSerializer
    queryset = Station.objects.filter(is_active=True)
    pagination_class = None

    @method_decorator(cache_page(300))
    def list(self, request, *args, **kwargs):
        return super().list(request, *args, **kwargs)


class StationDetailView(generics.RetrieveAPIView):
    """Get station by code."""
    serializer_class = StationSerializer
    lookup_field = 'code'
    queryset = Station.objects.filter(is_active=True)


class TrainDetailView(generics.RetrieveAPIView):
    """Get full train details including schedule and classes."""
    serializer_class = TrainDetailSerializer
    queryset = Train.objects.filter(is_active=True).prefetch_related(
        'schedules__station', 'classes', 'source_station', 'destination_station'
    )


class TrainScheduleView(APIView):
    """Get schedule for a specific train."""
    def get(self, request, pk):
        schedules = Schedule.objects.filter(
            train_id=pk
        ).select_related('station').order_by('stop_number')
        serializer = ScheduleSerializer(schedules, many=True)
        return Response(serializer.data)


class TrainSearchView(APIView):
    """
    Search trains between two stations on a given date.

    GET /api/trains/search?from=NDLS&to=BCT&date=2026-01-15&class=3A

    Returns trains that stop at both stations (from before to),
    running on the given date's day of week, with fare calculations.
    """

    @method_decorator(cache_page(60))
    def get(self, request):
        from_code = request.query_params.get('from', '').upper()
        to_code = request.query_params.get('to', '').upper()
        date_str = request.query_params.get('date', '')
        class_filter = request.query_params.get('class', '')

        # Validate params
        if not from_code or not to_code:
            return Response(
                {'error': 'Both "from" and "to" station codes are required'},
                status=status.HTTP_400_BAD_REQUEST
            )

        if from_code == to_code:
            return Response(
                {'error': 'Source and destination cannot be the same'},
                status=status.HTTP_400_BAD_REQUEST
            )

        # Parse date
        try:
            if date_str:
                journey_date = datetime.date.fromisoformat(date_str)
            else:
                journey_date = datetime.date.today()
        except ValueError:
            return Response(
                {'error': 'Invalid date format. Use YYYY-MM-DD'},
                status=status.HTTP_400_BAD_REQUEST
            )

        day_name = DAY_MAP[journey_date.weekday()]

        # Validate stations exist
        try:
            from_station = Station.objects.get(code=from_code, is_active=True)
            to_station = Station.objects.get(code=to_code, is_active=True)
        except Station.DoesNotExist:
            return Response(
                {'error': 'One or both station codes are invalid'},
                status=status.HTTP_404_NOT_FOUND
            )

        # Find trains that stop at both stations (from_stop before to_stop)
        # and run on the journey day
        trains_with_from = Schedule.objects.filter(
            station=from_station
        ).values_list('train_id', 'stop_number', 'departure_time', 'day_offset', 'distance_km')

        from_stops = {t[0]: t for t in trains_with_from}  # train_id → (id, stop, time, day, dist)

        trains_with_to = Schedule.objects.filter(
            station=to_station,
            train_id__in=from_stops.keys()
        ).values_list('train_id', 'stop_number', 'arrival_time', 'day_offset', 'distance_km')

        results = []

        for train_id, to_stop, arr_time, arr_day, to_dist in trains_with_to:
            from_data = from_stops.get(train_id)
            if not from_data:
                continue

            _, from_stop, dep_time, dep_day, from_dist = from_data

            # Ensure from comes before to in the route
            if from_stop >= to_stop:
                continue

            # Check train runs on this day
            try:
                train = Train.objects.get(id=train_id, is_active=True)
            except Train.DoesNotExist:
                continue

            if day_name not in train.running_days:
                continue

            # Calculate distance
            distance = to_dist - from_dist

            # Get available classes with fares
            classes_qs = TrainClass.objects.filter(train=train, is_active=True)
            if class_filter:
                classes_qs = classes_qs.filter(class_type=class_filter.upper())

            available_classes = []
            for tc in classes_qs:
                fare = tc.calculate_fare(distance)
                available_classes.append({
                    'class_type': tc.class_type,
                    'total_seats': tc.total_seats,
                    'fare': fare,
                    'id': str(tc.id),
                })

            if not available_classes:
                continue

            # Calculate duration
            duration = 0
            if dep_time and arr_time:
                dep_dt = datetime.datetime.combine(journey_date, dep_time)
                arr_dt = datetime.datetime.combine(
                    journey_date + datetime.timedelta(days=arr_day - dep_day),
                    arr_time
                )
                duration = int((arr_dt - dep_dt).total_seconds() / 60)

            results.append({
                'train': TrainListSerializer(train).data,
                'departure_time': dep_time,
                'arrival_time': arr_time,
                'departure_day_offset': dep_day,
                'arrival_day_offset': arr_day,
                'duration_minutes': duration,
                'distance_km': distance,
                'available_classes': available_classes,
            })

        # Sort by departure time
        results.sort(key=lambda x: str(x['departure_time'] or ''))

        return Response({
            'from_station': StationSerializer(from_station).data,
            'to_station': StationSerializer(to_station).data,
            'date': str(journey_date),
            'day': day_name,
            'count': len(results),
            'trains': results,
        })


@api_view(['GET'])
def health_check(request):
    """Health check endpoint."""
    return Response({'status': 'ok', 'service': 'train-service'})
