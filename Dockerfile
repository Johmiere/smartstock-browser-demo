FROM python:3.12-slim
WORKDIR /app
COPY smartstock-classic.zip /tmp/
RUN python -m zipfile -e /tmp/smartstock-classic.zip /app && pip install --no-cache-dir -r requirements.txt
# Fail the build instead of relying on a fresh model download after every sleep.
RUN python -B -c "from app.services.bolt_cpu import BoltTiny; BoltTiny('chronos-tiny.safetensors')"
CMD ["python", "-B", "serve.py"]
