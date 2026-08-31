"""
JSON-RPC 2.0 Endpoint for internal service-to-service calls.

The booking-service calls this instead of REST to get fare/seat data
during the booking transaction — demonstrating RPC pattern alongside REST.

Supported methods:
  - get_seat_count(train_id, class_type) → int
  - get_fare(train_id, class_type, from_station_code, to_station_code) → float
  - validate_train(train_id, date) → {valid: bool, reason: str}
  - get_train_info(train_id) → {train_number, name, ...}
"""
import json
import datetime
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from .models import Train, TrainClass, Schedule, Station

DAY_MAP = {
    0: 'MON', 1: 'TUE', 2: 'WED', 3: 'THU',
    4: 'FRI', 5: 'SAT', 6: 'SUN'
}


def make_rpc_response(result=None, error=None, req_id=None):
    """Build a JSON-RPC 2.0 response."""
    resp = {'jsonrpc': '2.0', 'id': req_id}
    if error:
        resp['error'] = error
    else:
        resp['result'] = result
    return JsonResponse(resp)


def rpc_get_seat_count(params):
    """Get total seat count for a train+class combination."""
    train_id = params.get('train_id')
    class_type = params.get('class_type', '').upper()

    if not train_id or not class_type:
        return None, {'code': -32602, 'message': 'train_id and class_type are required'}

    try:
        tc = TrainClass.objects.get(train_id=train_id, class_type=class_type, is_active=True)
        return {'total_seats': tc.total_seats, 'class_type': tc.class_type}, None
    except TrainClass.DoesNotExist:
        return None, {'code': -32001, 'message': f'No class {class_type} found for train {train_id}'}


def rpc_get_fare(params):
    """Calculate fare for a journey segment."""
    train_id = params.get('train_id')
    class_type = params.get('class_type', '').upper()
    from_code = params.get('from_station_code', '').upper()
    to_code = params.get('to_station_code', '').upper()

    if not all([train_id, class_type, from_code, to_code]):
        return None, {'code': -32602, 'message': 'train_id, class_type, from_station_code, to_station_code required'}

    try:
        tc = TrainClass.objects.get(train_id=train_id, class_type=class_type, is_active=True)
    except TrainClass.DoesNotExist:
        return None, {'code': -32001, 'message': f'Class {class_type} not found for train'}

    try:
        from_schedule = Schedule.objects.get(train_id=train_id, station__code=from_code)
        to_schedule = Schedule.objects.get(train_id=train_id, station__code=to_code)
    except Schedule.DoesNotExist:
        return None, {'code': -32001, 'message': 'Station not found in train route'}

    if from_schedule.stop_number >= to_schedule.stop_number:
        return None, {'code': -32003, 'message': 'from_station must come before to_station in route'}

    distance = to_schedule.distance_km - from_schedule.distance_km
    fare = tc.calculate_fare(distance)

    return {
        'fare': fare,
        'distance_km': distance,
        'class_type': class_type,
        'fare_per_km': float(tc.fare_per_km),
    }, None


def rpc_validate_train(params):
    """Validate if a train exists and runs on a given date."""
    train_id = params.get('train_id')
    date_str = params.get('date')

    if not train_id:
        return None, {'code': -32602, 'message': 'train_id is required'}

    try:
        train = Train.objects.get(id=train_id, is_active=True)
    except Train.DoesNotExist:
        return {'valid': False, 'reason': 'Train not found or inactive'}, None

    if date_str:
        try:
            journey_date = datetime.date.fromisoformat(date_str)
        except ValueError:
            return None, {'code': -32602, 'message': 'Invalid date format. Use YYYY-MM-DD'}

        day_name = DAY_MAP[journey_date.weekday()]
        if day_name not in train.running_days:
            return {
                'valid': False,
                'reason': f'Train does not run on {day_name}',
                'running_days': train.running_days
            }, None

    return {
        'valid': True,
        'train_number': train.train_number,
        'name': train.name,
        'train_type': train.train_type,
    }, None


def rpc_get_train_info(params):
    """Get full train info for booking confirmation."""
    train_id = params.get('train_id')

    if not train_id:
        return None, {'code': -32602, 'message': 'train_id is required'}

    try:
        train = Train.objects.select_related(
            'source_station', 'destination_station'
        ).get(id=train_id, is_active=True)
    except Train.DoesNotExist:
        return None, {'code': -32001, 'message': 'Train not found'}

    classes = list(TrainClass.objects.filter(
        train=train, is_active=True
    ).values('class_type', 'total_seats', 'fare_per_km'))

    return {
        'train_id': str(train.id),
        'train_number': train.train_number,
        'name': train.name,
        'train_type': train.train_type,
        'source': {'code': train.source_station.code, 'name': train.source_station.name},
        'destination': {'code': train.destination_station.code, 'name': train.destination_station.name},
        'running_days': train.running_days,
        'classes': [{**c, 'fare_per_km': float(c['fare_per_km'])} for c in classes],
    }, None


# Method registry
RPC_METHODS = {
    'get_seat_count': rpc_get_seat_count,
    'get_fare': rpc_get_fare,
    'validate_train': rpc_validate_train,
    'get_train_info': rpc_get_train_info,
}


@csrf_exempt
@require_POST
def rpc_endpoint(request):
    """
    JSON-RPC 2.0 handler.

    Request:  {"jsonrpc": "2.0", "method": "get_fare", "params": {...}, "id": 1}
    Response: {"jsonrpc": "2.0", "result": {...}, "id": 1}
    """
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return make_rpc_response(
            error={'code': -32700, 'message': 'Parse error'},
            req_id=None
        )

    # Validate JSON-RPC structure
    if body.get('jsonrpc') != '2.0':
        return make_rpc_response(
            error={'code': -32600, 'message': 'Invalid Request: jsonrpc must be "2.0"'},
            req_id=body.get('id')
        )

    method = body.get('method')
    params = body.get('params', {})
    req_id = body.get('id')

    if method not in RPC_METHODS:
        return make_rpc_response(
            error={'code': -32601, 'message': f'Method not found: {method}'},
            req_id=req_id
        )

    # Execute RPC method
    try:
        result, error = RPC_METHODS[method](params)
        return make_rpc_response(result=result, error=error, req_id=req_id)
    except Exception as e:
        return make_rpc_response(
            error={'code': -32000, 'message': f'Internal error: {str(e)}'},
            req_id=req_id
        )
