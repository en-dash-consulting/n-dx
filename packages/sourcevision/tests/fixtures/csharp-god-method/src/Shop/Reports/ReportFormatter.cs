using Shop.Billing;
using Shop.Orders;

namespace Shop.Reports;

// A focused class: a few calls each, never a god function.
public class ReportFormatter
{
    public string Line(Order order)
    {
        var total = Pricing.Round(order.Subtotal);
        return Format(order.Id, total);
    }

    private static string Format(string id, decimal total) => Pad(id) + total;

    private static string Pad(string text) => text.PadRight(12);
}
