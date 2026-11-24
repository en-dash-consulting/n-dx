using System;
using Shop.Billing;
using Shop.Notifications;
using Shop.Stock;

namespace Shop.Orders;

/// <summary>
/// A god class: Process() validates, prices, reserves, bills, notifies and
/// audits in one method, calling 33 distinct functions.
/// </summary>
public class OrderProcessor
{
    private readonly IInventory _inventory;
    private readonly Mailer _mailer;

    public OrderProcessor(IInventory inventory, Mailer mailer)
    {
        _inventory = inventory;
        _mailer = mailer;
    }

    public decimal Process(Order order)
    {
        // Validation
        EnsureId(order);
        EnsureCustomer(order);
        EnsureSubtotal(order);
        CheckFraud(order);
        CheckLimits(order);
        CheckRegion(order);

        // Pricing
        var discounted = Pricing.ApplyDiscount(order.Subtotal, DiscountRate(order));
        var tax = Pricing.Tax(discounted);
        var shipping = Pricing.Shipping(discounted);
        var total = Pricing.Round(discounted + tax + shipping);
        total = ApplyCoupon(order, total);
        total = ApplyLoyalty(order, total);
        total = ApplyGiftCard(order, total);

        // Stock
        if (!_inventory.Reserve(order.Id))
        {
            _inventory.Release(order.Id);
            throw new InvalidOperationException("out of stock");
        }
        LogAvailability(_inventory.Available(order.Id));

        // Billing
        var invoice = CreateInvoice(order, total);
        ChargeCard(order, invoice);
        RecordPayment(order, invoice);
        IssueReceipt(order, invoice);

        // Notifications
        _mailer.Send(order.Customer, "Order placed");
        _mailer.Queue(order.Customer);
        NotifyWarehouse(order);
        NotifyAccounting(order);
        NotifyAnalytics(order);

        // Audit
        AuditStart(order);
        AuditTotals(order, total);
        AuditStock(order);
        AuditEnd(order);
        Archive(order);
        Cleanup(order);
        return total;
    }

    private void EnsureId(Order order) { }
    private void EnsureCustomer(Order order) { }
    private void EnsureSubtotal(Order order) { }
    private void CheckFraud(Order order) { }
    private void CheckLimits(Order order) { }
    private void CheckRegion(Order order) { }
    private decimal DiscountRate(Order order) => 0.1m;
    private decimal ApplyCoupon(Order order, decimal total) => total;
    private decimal ApplyLoyalty(Order order, decimal total) => total;
    private decimal ApplyGiftCard(Order order, decimal total) => total;
    private void LogAvailability(int available) { }
    private string CreateInvoice(Order order, decimal total) => order.Id;
    private void ChargeCard(Order order, string invoice) { }
    private void RecordPayment(Order order, string invoice) { }
    private void IssueReceipt(Order order, string invoice) { }
    private void NotifyWarehouse(Order order) { }
    private void NotifyAccounting(Order order) { }
    private void NotifyAnalytics(Order order) { }
    private void AuditStart(Order order) { }
    private void AuditTotals(Order order, decimal total) { }
    private void AuditStock(Order order) { }
    private void AuditEnd(Order order) { }
    private void Archive(Order order) { }
    private void Cleanup(Order order) { }
}
