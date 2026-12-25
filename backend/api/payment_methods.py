from .models import Payment

PAYMENT_METHOD_CHOICES = list(Payment.Method.choices)
METHODS_REQUIRING_MPESA_CODE = {"PAYBILL", "TILL", "SENDMONEY"}