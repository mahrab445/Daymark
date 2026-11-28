import os
import re
import calendar as calendar_module
from datetime import datetime, timedelta
from functools import wraps
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from bson.objectid import ObjectId
from bson.errors import InvalidId
from flask import Flask, render_template, request, redirect, url_for, session, flash
from pymongo import MongoClient
from werkzeug.security import generate_password_hash, check_password_hash
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
app.secret_key = os.getenv("SECRET_KEY", "change-this-secret-key")
app.jinja_env.globals["asset_version"] = lambda filename: os.path.getmtime(
    os.path.join(app.static_folder, filename)
)
app.config.update(
    PERMANENT_SESSION_LIFETIME=timedelta(days=3650),
    SESSION_REFRESH_EACH_REQUEST=True,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.getenv("RENDER") == "true",
)

mongo_uri = os.getenv("MONGO_URI")
if not mongo_uri:
    raise RuntimeError("MONGO_URI is missing. Add it to your .env file.")

client = MongoClient(mongo_uri)
db = client[os.getenv("DB_NAME", "daily_routine_tracker")]
users = db["users"]
tasks = db["tasks"]
syllabus_entries = db["syllabus_entries"]
money_records = db["money_records"]
DHAKA_TZ = ZoneInfo("Asia/Dhaka")


def dhaka_now():
    return datetime.now(DHAKA_TZ)


def dhaka_today():
    return dhaka_now().date()


def drive_file_id_from_link(link):
    """Accept a Google Drive share URL and return its file ID."""
    try:
        parsed = urlparse(link.strip())
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or parsed.hostname != "drive.google.com":
        return None
    match = re.search(r"/d/([A-Za-z0-9_-]+)", parsed.path)
    if match:
        return match.group(1)
    file_id = parse_qs(parsed.query).get("id", [None])[0]
    return file_id if file_id and re.fullmatch(r"[A-Za-z0-9_-]+", file_id) else None


def drive_photo_url(user):
    file_id = user.get("photo_drive_id") if user else None
    return f"https://drive.google.com/thumbnail?id={file_id}&sz=w256" if file_id else None


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if "user_id" not in session:
            return redirect(url_for("login"))
        return view(*args, **kwargs)
    return wrapped


@app.route("/")
def index():
    if "user_id" in session:
        return redirect(url_for("dashboard"))
    return redirect(url_for("login"))


@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "POST":
        username = request.form.get("username", "").strip()
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")

        if not username or not email or len(password) < 6:
            flash("Please complete all fields. Password must be at least 6 characters.", "error")
            return render_template("register.html")

        if users.find_one({"email": email}):
            flash("An account with this email already exists.", "error")
            return render_template("register.html")

        result = users.insert_one({
            "username": username,
            "email": email,
            "photo_drive_id": None,
            "password": generate_password_hash(password),
            "created_at": dhaka_now()
        })
        session["user_id"] = str(result.inserted_id)
        session["username"] = username
        session.permanent = True
        return redirect(url_for("dashboard"))

    return render_template("register.html")


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        user = users.find_one({"email": email})

        if user and check_password_hash(user["password"], password):
            session["user_id"] = str(user["_id"])
            session["username"] = user["username"]
            session.permanent = True
            return redirect(url_for("dashboard"))

        flash("Incorrect email or password.", "error")

    return render_template("login.html")


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.route("/dashboard")
@login_required
def dashboard():
    current_now = dhaka_now()
    today = current_now.date()
    today_string = today.isoformat()
    selected_date = request.args.get("date", today_string)
    try:
        selected_day = datetime.strptime(selected_date, "%Y-%m-%d").date()
    except ValueError:
        selected_date = today_string
        selected_day = today

    user_id = ObjectId(session["user_id"])
    current_user = users.find_one({"_id": user_id})
    if not current_user:
        session.clear()
        return redirect(url_for("login"))
    day_tasks = list(tasks.find({
        "user_id": user_id,
        "task_date": selected_date
    }).sort("created_at", 1))

    for task in day_tasks:
        # Older tasks predate categories; keep them visible in the default group.
        task.setdefault("category", "Daily Routine")
        task_time = task.get("task_time", "")
        if task_time:
            try:
                task["display_task_time"] = datetime.strptime(task_time, "%H:%M").strftime("%I:%M %p").lstrip("0")
            except ValueError:
                task["display_task_time"] = task_time
        # Stable sort keeps equal-time tasks in their original creation order.
    day_tasks.sort(key=lambda task: (not bool(task.get("task_time")), task.get("task_time", "")))
    category_counts = {
        "All": len(day_tasks),
        "Daily Routine": sum(task["category"] == "Daily Routine" for task in day_tasks),
        "Academic": sum(task["category"] == "Academic" for task in day_tasks),
    }
    selected_category = request.args.get("category", "All")
    if selected_category not in category_counts:
        selected_category = "All"
    visible_tasks = (
        day_tasks if selected_category == "All"
        else [task for task in day_tasks if task["category"] == selected_category]
    )

    total = len(day_tasks)
    completed = sum(1 for task in day_tasks if task.get("completed"))
    pending = total - completed
    percentage = round((completed / total) * 100) if total else 0

    return render_template(
        "dashboard.html",
        tasks=visible_tasks,
        selected_date=selected_date,
        selected_weekday=selected_day.strftime("%A"),
        current_date=today,
        current_weekday=current_now.strftime("%A"),
        selected_category=selected_category,
        category_counts=category_counts,
        total=total,
        completed=completed,
        pending=pending,
        percentage=percentage,
        active_page="routine",
        can_add_tasks=selected_day >= today,
        can_edit_tasks=selected_day >= today,
        can_toggle_tasks=selected_day == today,
        current_user=current_user,
        photo_url=drive_photo_url(current_user),
        today=dhaka_today().isoformat()
    )


@app.route("/syllabus")
@login_required
def syllabus():
    user_id = ObjectId(session["user_id"])
    entries = list(syllabus_entries.find({"user_id": user_id}).sort([("subject_key", 1), ("topic_key", 1)]))
    subjects = {}
    for entry in entries:
        key = entry.get("subject_key") or entry["subject"].casefold()
        subjects.setdefault(key, {"name": entry["subject"], "topics": []})["topics"].append(entry)
    return render_section_page(
        "syllabus", "My Syllabus", subjects=list(subjects.values()),
    )


@app.route("/syllabus/add", methods=["POST"])
@login_required
def add_syllabus_entry():
    subject = request.form.get("subject", "").strip()
    topic = request.form.get("topic", "").strip()
    note = request.form.get("note", "").strip()
    if subject and topic and len(subject) <= 100 and len(topic) <= 160 and len(note) <= 1000:
        syllabus_entries.insert_one({
            "user_id": ObjectId(session["user_id"]),
            "subject": subject,
            "subject_key": subject.casefold(),
            "topic": topic,
            "topic_key": topic.casefold(),
            "note": note,
            "created_at": dhaka_now(),
        })
    return redirect(url_for("syllabus"))


@app.route("/syllabus/edit/<entry_id>", methods=["POST"])
@login_required
def edit_syllabus_entry(entry_id):
    subject = request.form.get("subject", "").strip()
    topic = request.form.get("topic", "").strip()
    note = request.form.get("note", "").strip()
    if subject and topic and len(subject) <= 100 and len(topic) <= 160 and len(note) <= 1000:
        try:
            entry_object_id = ObjectId(entry_id)
        except InvalidId:
            return redirect(url_for("syllabus"))
        syllabus_entries.update_one(
            {"_id": entry_object_id, "user_id": ObjectId(session["user_id"])},
            {"$set": {
                "subject": subject, "subject_key": subject.casefold(),
                "topic": topic, "topic_key": topic.casefold(), "note": note,
            }},
        )
    return redirect(url_for("syllabus"))


@app.route("/syllabus/delete/<entry_id>", methods=["POST"])
@login_required
def delete_syllabus_entry(entry_id):
    try:
        syllabus_entries.delete_one({
            "_id": ObjectId(entry_id), "user_id": ObjectId(session["user_id"]),
        })
    except InvalidId:
        pass
    return redirect(url_for("syllabus"))


@app.route("/money")
@login_required
def money():
    user_id = ObjectId(session["user_id"])
    today = dhaka_today().isoformat()
    active_section = request.args.get("section", "expenses")
    if active_section not in {"expenses", "savings", "loans"}:
        active_section = "expenses"
    selected_date = request.args.get("date", today)
    try:
        datetime.strptime(selected_date, "%Y-%m-%d")
    except ValueError:
        selected_date = today
    expenses = list(money_records.find({
        "user_id": user_id, "kind": "expense", "date": selected_date,
    }).sort("created_at", -1))
    savings_entries = list(money_records.find({
        "user_id": user_id, "kind": "saving",
    }).sort("created_at", -1))
    opening_savings = money_records.find_one({"user_id": user_id, "kind": "savings"})
    loans = list(money_records.find({
        "user_id": user_id, "kind": "loan", "paid": {"$ne": True},
    }).sort("created_at", -1))
    return render_section_page(
        "money", "Amar TAKA", money_date=selected_date, today=today,
        active_money_section=active_section,
        expenses=expenses, expense_total=sum(item["amount"] for item in expenses),
        expense_count=len(expenses), savings_entries=savings_entries,
        savings_amount=(opening_savings or {}).get("amount", 0) + sum(item["amount"] for item in savings_entries),
        savings_count=len(savings_entries), loans=loans,
        loan_total=sum(item["amount"] for item in loans),
        loan_count=len(loans),
    )


def valid_money_amount(value):
    try:
        amount = round(float(value), 2)
    except (TypeError, ValueError):
        return None
    return amount if 0 < amount <= 1000000000 else None


@app.route("/money/expense/add", methods=["POST"])
@login_required
def add_money_expense():
    user_id = ObjectId(session["user_id"])
    amount = valid_money_amount(request.form.get("amount"))
    title = request.form.get("title", "").strip()
    date = request.form.get("date", dhaka_today().isoformat())
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        date = dhaka_today().isoformat()
    if amount is not None and title and len(title) <= 120:
        money_records.insert_one({
            "user_id": user_id, "kind": "expense", "amount": amount,
            "title": title, "date": date, "created_at": dhaka_now(),
        })
    return redirect(url_for("money", date=date) + "#daily-expenses")


@app.route("/money/savings", methods=["POST"])
@login_required
def update_savings():
    amount = valid_money_amount(request.form.get("amount"))
    title = request.form.get("title", "").strip() or "Savings added"
    if amount is not None and len(title) <= 120:
        money_records.insert_one({
            "user_id": ObjectId(session["user_id"]), "kind": "saving",
            "amount": amount, "title": title, "created_at": dhaka_now(),
        })
    return redirect(url_for("money", section="savings") + "#savings")


@app.route("/money/loan/add", methods=["POST"])
@login_required
def add_money_loan():
    person = request.form.get("person", "").strip()
    amount = valid_money_amount(request.form.get("amount"))
    note = request.form.get("note", "").strip()
    if person and len(person) <= 100 and amount is not None and len(note) <= 240:
        money_records.insert_one({
            "user_id": ObjectId(session["user_id"]), "kind": "loan",
            "person": person, "amount": amount, "note": note,
            "paid": False, "created_at": dhaka_now(),
        })
    return redirect(url_for("money", section="loans") + "#loans")


@app.route("/money/loan/paid/<entry_id>", methods=["POST"])
@login_required
def mark_money_loan_paid(entry_id):
    try:
        money_records.update_one(
            {"_id": ObjectId(entry_id), "user_id": ObjectId(session["user_id"]), "kind": "loan"},
            {"$set": {"paid": True, "paid_at": dhaka_now()}},
        )
    except InvalidId:
        pass
    return redirect(url_for("money", section="loans") + "#loans")


@app.route("/money/delete/<entry_id>", methods=["POST"])
@login_required
def delete_money_record(entry_id):
    selected_date = request.args.get("date", dhaka_today().isoformat())
    try:
        money_records.delete_one({
            "_id": ObjectId(entry_id), "user_id": ObjectId(session["user_id"]),
            "kind": {"$in": ["expense", "saving"]},
        })
    except InvalidId:
        pass
    return redirect(url_for(
        "money", section=request.args.get("section", "expenses"), date=selected_date,
    ) + "#money-list")


@app.route("/calendar")
@login_required
def calendar_page():
    today = dhaka_today()
    selected_date_value = request.args.get("date")
    selected_day = today
    if selected_date_value:
        try:
            selected_day = datetime.strptime(selected_date_value, "%Y-%m-%d").date()
        except ValueError:
            selected_day = today
    month_value = request.args.get("month")
    try:
        month_start = datetime.strptime(month_value, "%Y-%m").date().replace(day=1) if month_value else selected_day.replace(day=1)
    except ValueError:
        month_start = selected_day.replace(day=1)

    month_end = month_start.replace(
        day=calendar_module.monthrange(month_start.year, month_start.month)[1]
    )
    previous_month = (month_start - timedelta(days=1)).replace(day=1)
    next_month = (month_end + timedelta(days=1)).replace(day=1)
    user_id = ObjectId(session["user_id"])
    month_tasks = list(tasks.find({
        "user_id": user_id,
        "task_date": {"$gte": month_start.isoformat(), "$lte": month_end.isoformat()},
    }).sort([("task_date", 1), ("task_time", 1)]))
    task_counts = {}
    for task in month_tasks:
        task_counts[task["task_date"]] = task_counts.get(task["task_date"], 0) + 1
    selected_tasks = [task for task in month_tasks if task.get("task_date") == selected_day.isoformat()]
    for task in selected_tasks:
        task_time = task.get("task_time", "")
        try:
            task["display_task_time"] = datetime.strptime(task_time, "%H:%M").strftime("%I:%M %p").lstrip("0") if task_time else ""
        except ValueError:
            task["display_task_time"] = task_time

    weeks = calendar_module.Calendar(firstweekday=6).monthdatescalendar(month_start.year, month_start.month)
    return render_section_page(
        "calendar", "Calendar", calendar_month=month_start,
        previous_calendar_month=previous_month, next_calendar_month=next_month,
        calendar_month_label=month_start.strftime("%B %Y"),
        calendar_weeks=weeks, calendar_task_counts=task_counts,
        selected_calendar_day=selected_day, current_day=today,
        selected_calendar_tasks=selected_tasks,
    )


def render_section_page(active_page, title, **page_data):
    current_user = users.find_one({"_id": ObjectId(session["user_id"])})
    if not current_user:
        session.clear()
        return redirect(url_for("login"))
    return render_template(
        "section_page.html",
        active_page=active_page,
        page_title=title,
        current_user=current_user,
        photo_url=drive_photo_url(current_user),
        current_now=dhaka_now(),
        **page_data,
    )


@app.route("/profile", methods=["GET", "POST"])
@login_required
def profile():
    user_id = ObjectId(session["user_id"])
    current_user = users.find_one({"_id": user_id})
    if not current_user:
        session.clear()
        return redirect(url_for("login"))

    if request.method == "POST":
        username = request.form.get("username", "").strip()
        drive_link = request.form.get("drive_photo_url", "").strip()
        photo_id = drive_file_id_from_link(drive_link) if drive_link else None

        if not username or len(username) > 40:
            flash("Please enter a name up to 40 characters long.", "error")
        elif drive_link and not photo_id:
            flash("Please paste a valid Google Drive file sharing link.", "error")
        else:
            users.update_one(
                {"_id": user_id},
                {"$set": {"username": username, "photo_drive_id": photo_id}}
            )
            session["username"] = username
            flash("Profile updated.", "success")
            return redirect(url_for("profile"))

        current_user["username"] = username or current_user["username"]
        return render_template(
            "profile.html", current_user=current_user,
        active_page="profile",
            photo_url=drive_photo_url(current_user), drive_photo_url_input=drive_link
        )

    return render_template(
        "profile.html", current_user=current_user,
        active_page="profile",
        photo_url=drive_photo_url(current_user),
        drive_photo_url_input=(
            f"https://drive.google.com/file/d/{current_user['photo_drive_id']}/view?usp=sharing"
            if current_user.get("photo_drive_id") else ""
        )
    )


@app.route("/tasks/add", methods=["POST"])
@login_required
def add_task():
    title = request.form.get("title", "").strip()
    task_date = request.form.get("task_date", dhaka_today().isoformat())
    description = request.form.get("description", "").strip()
    task_time = request.form.get("task_time", "").strip()
    task_category = request.form.get("category", "Daily Routine").strip()
    if task_category not in ("Daily Routine", "Academic"):
        task_category = "Daily Routine"

    try:
        datetime.strptime(task_date, "%Y-%m-%d")
    except ValueError:
        task_date = dhaka_today().isoformat()

    if task_date < dhaka_today().isoformat():
        flash("Past dates are view-only. You can't add a task there.", "error")
        return redirect(url_for("dashboard", date=task_date, category=task_category))

    try:
        if task_time:
            datetime.strptime(task_time, "%H:%M")
    except ValueError:
        task_time = ""

    if title:
        tasks.insert_one({
            "user_id": ObjectId(session["user_id"]),
            "title": title,
            "description": description,
            "task_date": task_date,
            "task_time": task_time,
            "category": task_category,
            "completed": False,
            "created_at": dhaka_now()
        })
    return redirect(url_for("dashboard", date=task_date, category=task_category))


@app.route("/tasks/toggle/<task_id>", methods=["POST"])
@login_required
def toggle_task(task_id):
    task = tasks.find_one({"_id": ObjectId(task_id), "user_id": ObjectId(session["user_id"])})
    if task and task.get("task_date") == dhaka_today().isoformat():
        tasks.update_one({"_id": task["_id"]}, {"$set": {"completed": not task.get("completed", False)}})
    elif task:
        flash("Only today's tasks can be marked complete.", "error")
    return redirect(url_for(
        "dashboard",
        date=request.form.get("task_date", dhaka_today().isoformat()),
        category=request.form.get("category", "All")
    ))


@app.route("/tasks/delete/<task_id>", methods=["POST"])
@login_required
def delete_task(task_id):
    task = tasks.find_one({"_id": ObjectId(task_id), "user_id": ObjectId(session["user_id"])})
    if task and task.get("task_date", "") >= dhaka_today().isoformat():
        tasks.delete_one({"_id": task["_id"]})
    elif task:
        flash("Past tasks are view-only and can't be changed.", "error")
    return redirect(url_for(
        "dashboard",
        date=request.form.get("task_date", dhaka_today().isoformat()),
        category=request.form.get("category", "All")
    ))


@app.route("/tasks/edit/<task_id>", methods=["POST"])
@login_required
def edit_task(task_id):
    title = request.form.get("title", "").strip()
    task_time = request.form.get("task_time", "").strip()
    task_date = request.form.get("task_date", dhaka_today().isoformat())
    try:
        if task_time:
            datetime.strptime(task_time, "%H:%M")
    except ValueError:
        task_time = ""
    task = tasks.find_one({"_id": ObjectId(task_id), "user_id": ObjectId(session["user_id"])})
    if task and task.get("task_date", "") >= dhaka_today().isoformat() and title:
        tasks.update_one(
            {"_id": task["_id"]},
            {"$set": {"title": title, "task_time": task_time}}
        )
    elif task:
        flash("Past tasks are view-only and can't be changed.", "error")
    return redirect(url_for(
        "dashboard",
        date=task_date,
        category=request.form.get("category", "All")
    ))


if __name__ == "__main__":
    # Enable the local reloader by default so saved template/Python changes appear
    # without manually stopping and starting the development server each time.
    app.run(debug=os.getenv("FLASK_DEBUG", "1") == "1")
