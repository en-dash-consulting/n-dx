namespace Shop.Billing;

public static class Pricing
{
    public static decimal Round(decimal amount) => decimal.Round(amount, 2);

    public static decimal ApplyDiscount(decimal amount, decimal rate) => Round(amount * (1 - rate));

    public static decimal Tax(decimal amount) => Round(amount * 0.2m);

    public static decimal Shipping(decimal amount) => amount > 100 ? 0 : 5;
}
