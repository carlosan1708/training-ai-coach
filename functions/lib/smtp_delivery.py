"""Keep authentication formatting and SMTP diagnostics safe for shared logs."""

import logging
from email.errors import HeaderParseError
from email.headerregistry import Address
from smtplib import SMTPRecipientsRefused


logger = logging.getLogger(__name__)


def smtp_sender(configured):
    value = (configured or "").strip()
    if not value:
        return ""
    try:
        address = Address(addr_spec=value)
    except (HeaderParseError, ValueError):
        return ""
    return address.addr_spec if address.username and address.domain else ""


def normalize_smtp_password(host, password):
    if host.strip().rstrip(".").casefold() == "smtp.gmail.com":
        return "".join(password.split())
    return password


def log_smtp_failure(operation, error):
    code = getattr(error, "smtp_code", None)
    if isinstance(error, SMTPRecipientsRefused):
        responses = error.recipients.values()
        code = next((response[0] for response in responses if type(response[0]) is int), None)
    logger.warning("SMTP delivery failed operation=%s error=%s smtp_code=%s",
                   operation, type(error).__name__, code if type(code) is int else None)
