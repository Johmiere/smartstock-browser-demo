FROM python:3.12-slim
WORKDIR /app
# POSIX timezone syntax uses the opposite sign. Philippine standard time is UTC+08.
ENV TZ=PHT-8
RUN python -c "import datetime as dt; assert dt.datetime.now().astimezone().utcoffset() == dt.timedelta(hours=8)"
COPY smartstock-classic.zip /tmp/
RUN python -m zipfile -e /tmp/smartstock-classic.zip /app && pip install --no-cache-dir -r requirements.txt
# Fail the build instead of relying on a fresh model download after every sleep.
RUN python -B -c "from app.services.bolt_cpu import BoltTiny; BoltTiny('chronos-tiny.safetensors')"
CMD ["python", "-B", "serve.py"]
