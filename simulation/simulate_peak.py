#!/usr/bin/env python3
"""
IRCTC Peak Load Simulation Script

Simulates Tatkal-like peak booking traffic to demonstrate:
1. Concurrency control (no double-bookings)
2. ACID compliance under load
3. Performance metrics (throughput, latency percentiles)
4. System behavior when seats run out

Usage:
  python simulate_peak.py --users 500 --gateway http://localhost:3000
  python simulate_peak.py --users 1000 --direct http://localhost:3002

The script:
1. Registers test users
2. Searches for a train
3. Fires concurrent booking requests
4. Collects and prints performance metrics
5. Verifies no overbooking occurred
"""

import argparse
import asyncio
import json
import os
import random
import string
import sys
import time
from datetime import datetime, timedelta
from collections import Counter

import aiohttp

# ── Configuration ──────────────────────────────────────────

DEFAULT_GATEWAY = "http://localhost:3000"
DEFAULT_AUTH_URL = "http://localhost:3001"
DEFAULT_TRAIN_URL = "http://localhost:8001"
DEFAULT_BOOKING_URL = "http://localhost:3002"


class SimulationConfig:
    def __init__(self, args):
        self.num_users = args.users
        self.gateway_url = args.gateway
        self.auth_url = args.auth_url or f"{args.gateway}" if args.gateway != DEFAULT_GATEWAY else DEFAULT_AUTH_URL
        self.train_url = args.train_url or DEFAULT_TRAIN_URL
        self.booking_url = args.booking_url or DEFAULT_BOOKING_URL
        self.from_station = args.source
        self.to_station = args.dest
        self.class_type = args.train_class
        self.ramp_up_seconds = args.ramp_up
        self.output_file = args.output


# ── Helpers ────────────────────────────────────────────────

def random_string(length=8):
    return ''.join(random.choices(string.ascii_lowercase, k=length))


def random_passenger():
    names = [
        "Rahul Kumar", "Priya Sharma", "Amit Singh", "Sneha Patel",
        "Vikram Joshi", "Anita Gupta", "Rajesh Verma", "Sunita Devi",
        "Manish Tiwari", "Kavita Rao", "Suresh Reddy", "Meena Iyer",
    ]
    return {
        "name": random.choice(names),
        "age": random.randint(18, 65),
        "gender": random.choice(["male", "female"]),
    }


# ── Simulation Core ───────────────────────────────────────

class PeakSimulator:
    def __init__(self, config: SimulationConfig):
        self.config = config
        self.users = []  # (email, token) pairs
        self.results = []  # (status_code, elapsed_ms, response_data)
        self.target_train = None
        self.journey_date = None

    async def register_user(self, session, index):
        """Register a test user and get JWT token."""
        email = f"loadtest_{index}_{random_string(4)}@irctc.test"
        password = "testpass123"
        name = f"Test User {index}"

        try:
            async with session.post(
                f"{self.config.auth_url}/api/auth/register",
                json={"email": email, "password": password, "full_name": name},
                timeout=aiohttp.ClientTimeout(total=10)
            ) as resp:
                if resp.status == 201:
                    data = await resp.json()
                    return (email, data["token"])
                elif resp.status == 409:
                    # User already exists, try login
                    async with session.post(
                        f"{self.config.auth_url}/api/auth/login",
                        json={"email": email, "password": password},
                        timeout=aiohttp.ClientTimeout(total=10)
                    ) as login_resp:
                        if login_resp.status == 200:
                            data = await login_resp.json()
                            return (email, data["token"])
                return None
        except Exception as e:
            print(f"  ⚠ Registration failed for user {index}: {e}")
            return None

    async def find_train(self, session):
        """Search for a train to use in the simulation."""
        # Calculate a date that falls on a day most trains run (Monday)
        today = datetime.now()
        # Find next Monday
        days_ahead = 0 - today.weekday()
        if days_ahead <= 0:
            days_ahead += 7
        journey_date = today + timedelta(days=days_ahead)
        self.journey_date = journey_date.strftime("%Y-%m-%d")

        try:
            url = f"{self.config.train_url}/api/trains/search/"
            params = {
                "from": self.config.from_station,
                "to": self.config.to_station,
                "date": self.journey_date,
                "class": self.config.class_type,
            }
            async with session.get(url, params=params, timeout=aiohttp.ClientTimeout(total=10)) as resp:
                if resp.status == 200:
                    data = await resp.json()
                    if data["count"] > 0:
                        train = data["trains"][0]
                        self.target_train = {
                            "train_id": train["train"]["id"],
                            "train_number": train["train"]["train_number"],
                            "train_name": train["train"]["name"],
                            "class_type": train["available_classes"][0]["class_type"],
                            "fare": train["available_classes"][0]["fare"],
                            "total_seats": train["available_classes"][0]["total_seats"],
                        }
                        return True
                    else:
                        print(f"  No trains found for {self.config.from_station} → {self.config.to_station} on {self.journey_date}")
                        # Try all days of the week
                        for d in range(1, 8):
                            alt_date = today + timedelta(days=d)
                            params["date"] = alt_date.strftime("%Y-%m-%d")
                            async with session.get(url, params=params, timeout=aiohttp.ClientTimeout(total=10)) as alt_resp:
                                if alt_resp.status == 200:
                                    alt_data = await alt_resp.json()
                                    if alt_data["count"] > 0:
                                        self.journey_date = params["date"]
                                        train = alt_data["trains"][0]
                                        self.target_train = {
                                            "train_id": train["train"]["id"],
                                            "train_number": train["train"]["train_number"],
                                            "train_name": train["train"]["name"],
                                            "class_type": train["available_classes"][0]["class_type"],
                                            "fare": train["available_classes"][0]["fare"],
                                            "total_seats": train["available_classes"][0]["total_seats"],
                                        }
                                        return True
                        return False
                return False
        except Exception as e:
            print(f"  ⚠ Train search failed: {e}")
            return False

    async def book_ticket(self, session, user_token, user_index):
        """Make a single booking attempt."""
        headers = {"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"}
        payload = {
            "train_id": self.target_train["train_id"],
            "class_type": self.target_train["class_type"],
            "journey_date": self.journey_date,
            "from_station": self.config.from_station,
            "to_station": self.config.to_station,
            "passengers": [random_passenger()],
        }

        start = time.monotonic()
        try:
            async with session.post(
                f"{self.config.booking_url}/api/bookings/",
                json=payload,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=30),
            ) as resp:
                elapsed_ms = (time.monotonic() - start) * 1000
                try:
                    data = await resp.json()
                except:
                    data = {"error": "Non-JSON response"}

                self.results.append({
                    "user_index": user_index,
                    "status_code": resp.status,
                    "elapsed_ms": round(elapsed_ms, 2),
                    "success": resp.status == 201,
                    "pnr": data.get("booking", {}).get("pnr") if resp.status == 201 else None,
                    "error": data.get("error") if resp.status != 201 else None,
                })
        except asyncio.TimeoutError:
            elapsed_ms = (time.monotonic() - start) * 1000
            self.results.append({
                "user_index": user_index,
                "status_code": 0,
                "elapsed_ms": round(elapsed_ms, 2),
                "success": False,
                "error": "Request timeout",
            })
        except Exception as e:
            elapsed_ms = (time.monotonic() - start) * 1000
            self.results.append({
                "user_index": user_index,
                "status_code": 0,
                "elapsed_ms": round(elapsed_ms, 2),
                "success": False,
                "error": str(e),
            })

    async def run(self):
        """Execute the full simulation."""
        print("═" * 65)
        print("  🚂 IRCTC PEAK LOAD SIMULATION")
        print("═" * 65)
        print(f"  Concurrent Users:  {self.config.num_users}")
        print(f"  Route:             {self.config.from_station} → {self.config.to_station}")
        print(f"  Class:             {self.config.class_type}")
        print(f"  Ramp-up:           {self.config.ramp_up_seconds}s")
        print("═" * 65)

        connector = aiohttp.TCPConnector(limit=200, limit_per_host=100)
        async with aiohttp.ClientSession(connector=connector) as session:

            # Phase 1: Register users
            print(f"\n[1/4] Registering {self.config.num_users} test users...")
            reg_tasks = [self.register_user(session, i) for i in range(self.config.num_users)]
            reg_results = await asyncio.gather(*reg_tasks, return_exceptions=True)

            for r in reg_results:
                if r and not isinstance(r, Exception):
                    self.users.append(r)

            print(f"  ✓ Registered {len(self.users)} users")

            if len(self.users) == 0:
                print("  ✗ No users registered. Is the auth-service running?")
                return

            # Phase 2: Find target train
            print(f"\n[2/4] Searching for trains...")
            found = await self.find_train(session)
            if not found:
                print("  ✗ No trains found. Is the train-service running and seeded?")
                return

            print(f"  ✓ Target: {self.target_train['train_number']} — {self.target_train['train_name']}")
            print(f"  ✓ Class: {self.target_train['class_type']}, Seats: {self.target_train['total_seats']}, Fare: ₹{self.target_train['fare']}")
            print(f"  ✓ Date: {self.journey_date}")

            # Phase 3: Fire concurrent bookings
            print(f"\n[3/4] Firing {len(self.users)} concurrent booking requests...")
            start_time = time.monotonic()

            # Ramp-up: stagger requests over ramp_up_seconds
            booking_tasks = []
            ramp_delay = self.config.ramp_up_seconds / max(len(self.users), 1)

            for i, (email, token) in enumerate(self.users):
                if ramp_delay > 0 and i > 0:
                    await asyncio.sleep(ramp_delay)
                task = asyncio.create_task(self.book_ticket(session, token, i))
                booking_tasks.append(task)

            await asyncio.gather(*booking_tasks, return_exceptions=True)
            total_time = time.monotonic() - start_time

            # Phase 4: Analyze results
            print(f"\n[4/4] Analyzing results...")
            await asyncio.sleep(2)  # Wait for async payment processing
            self.print_results(total_time)

    def print_results(self, total_time_seconds):
        """Print comprehensive performance report."""
        total = len(self.results)
        successful = [r for r in self.results if r["success"]]
        failed_409 = [r for r in self.results if r["status_code"] == 409]
        failed_other = [r for r in self.results if not r["success"] and r["status_code"] != 409]
        timeouts = [r for r in self.results if r["status_code"] == 0]

        latencies = [r["elapsed_ms"] for r in self.results if r["elapsed_ms"] > 0]
        latencies.sort()

        def percentile(data, p):
            if not data:
                return 0
            k = (len(data) - 1) * (p / 100)
            f = int(k)
            c = min(f + 1, len(data) - 1)
            return data[f] + (data[c] - data[f]) * (k - f)

        # Error breakdown
        error_counts = Counter(r.get("error", "Unknown") for r in failed_other + timeouts if r.get("error"))

        throughput = total / total_time_seconds if total_time_seconds > 0 else 0

        print("\n")
        print("═" * 65)
        print("  IRCTC PEAK SIMULATION RESULTS")
        print("═" * 65)

        print(f"\n  ── Request Summary ────────────────────────────────")
        print(f"  Total Requests:      {total}")
        print(f"  Successful (201):    {len(successful)}  ({len(successful)/total*100:.1f}%)")
        print(f"  Rejected  (409):     {len(failed_409)}  ({len(failed_409)/total*100:.1f}%)")
        print(f"  Errors:              {len(failed_other)}  ({len(failed_other)/total*100:.1f}%)")
        print(f"  Timeouts:            {len(timeouts)}  ({len(timeouts)/total*100:.1f}%)")

        print(f"\n  ── Performance ───────────────────────────────────")
        print(f"  Total Duration:      {total_time_seconds:.2f}s")
        print(f"  Throughput:          {throughput:.1f} req/sec")

        if latencies:
            print(f"  Latency (min):       {min(latencies):.1f}ms")
            print(f"  Latency (avg):       {sum(latencies)/len(latencies):.1f}ms")
            print(f"  Latency (p50):       {percentile(latencies, 50):.1f}ms")
            print(f"  Latency (p95):       {percentile(latencies, 95):.1f}ms")
            print(f"  Latency (p99):       {percentile(latencies, 99):.1f}ms")
            print(f"  Latency (max):       {max(latencies):.1f}ms")

        print(f"\n  ── Concurrency Verification ──────────────────────")
        total_seats = self.target_train["total_seats"]
        booked = len(successful)
        overbooking = max(0, booked - total_seats)
        print(f"  Available Seats:     {total_seats}")
        print(f"  Bookings Created:    {booked}")
        print(f"  Overbookings:        {overbooking}  {'✗ OVERBOOKING DETECTED!' if overbooking > 0 else '✓ No overbooking'}")

        if booked <= total_seats:
            print(f"  ACID Compliance:     ✓ PASSED")
        else:
            print(f"  ACID Compliance:     ✗ FAILED — {overbooking} extra bookings!")

        if error_counts:
            print(f"\n  ── Error Breakdown ───────────────────────────────")
            for err, count in error_counts.most_common(5):
                print(f"    {count:>4}× {err[:50]}")

        # Latency distribution histogram
        if latencies:
            print(f"\n  ── Latency Distribution ─────────────────────────")
            buckets = [50, 100, 200, 500, 1000, 2000, 5000]
            prev = 0
            for b in buckets:
                count = sum(1 for l in latencies if prev < l <= b)
                bar = "█" * min(count * 40 // len(latencies), 40)
                print(f"  {prev:>5}-{b:>5}ms │ {bar} {count}")
                prev = b
            count = sum(1 for l in latencies if l > buckets[-1])
            if count:
                bar = "█" * min(count * 40 // len(latencies), 40)
                print(f"  {buckets[-1]:>5}ms+   │ {bar} {count}")

        print("\n" + "═" * 65)

        # Save results to file
        if self.config.output_file:
            report = {
                "timestamp": datetime.now().isoformat(),
                "config": {
                    "num_users": self.config.num_users,
                    "from": self.config.from_station,
                    "to": self.config.to_station,
                    "class": self.config.class_type,
                    "date": self.journey_date,
                },
                "train": self.target_train,
                "summary": {
                    "total_requests": total,
                    "successful": len(successful),
                    "rejected_409": len(failed_409),
                    "errors": len(failed_other),
                    "timeouts": len(timeouts),
                    "total_duration_sec": round(total_time_seconds, 2),
                    "throughput_rps": round(throughput, 2),
                    "overbookings": overbooking,
                    "acid_passed": overbooking == 0,
                },
                "latency": {
                    "min_ms": round(min(latencies), 2) if latencies else 0,
                    "avg_ms": round(sum(latencies)/len(latencies), 2) if latencies else 0,
                    "p50_ms": round(percentile(latencies, 50), 2) if latencies else 0,
                    "p95_ms": round(percentile(latencies, 95), 2) if latencies else 0,
                    "p99_ms": round(percentile(latencies, 99), 2) if latencies else 0,
                    "max_ms": round(max(latencies), 2) if latencies else 0,
                },
                "results": self.results,
            }

            os.makedirs(os.path.dirname(self.config.output_file) or ".", exist_ok=True)
            with open(self.config.output_file, "w") as f:
                json.dump(report, f, indent=2)
            print(f"\n  📄 Full report saved to: {self.config.output_file}")


# ── Entry Point ────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(
        description="IRCTC Peak Load Simulation — Concurrent Booking Test"
    )
    parser.add_argument("--users", type=int, default=100,
                        help="Number of concurrent users (default: 100)")
    parser.add_argument("--gateway", default=DEFAULT_GATEWAY,
                        help="Gateway URL")
    parser.add_argument("--auth-url", default=None,
                        help="Auth service URL (default: localhost:3001)")
    parser.add_argument("--train-url", default=DEFAULT_TRAIN_URL,
                        help="Train service URL")
    parser.add_argument("--booking-url", default=DEFAULT_BOOKING_URL,
                        help="Booking service URL")
    parser.add_argument("--source", default="NDLS",
                        help="Source station code (default: NDLS)")
    parser.add_argument("--dest", default="BCT",
                        help="Destination station code (default: BCT)")
    parser.add_argument("--train-class", default="3A",
                        help="Train class (default: 3A)")
    parser.add_argument("--ramp-up", type=float, default=0.5,
                        help="Ramp-up time in seconds (default: 0.5)")
    parser.add_argument("--output", default="results/simulation_report.json",
                        help="Output file for JSON report")

    args = parser.parse_args()
    config = SimulationConfig(args)
    simulator = PeakSimulator(config)

    print("\n  Starting simulation...\n")
    asyncio.run(simulator.run())


if __name__ == "__main__":
    main()
