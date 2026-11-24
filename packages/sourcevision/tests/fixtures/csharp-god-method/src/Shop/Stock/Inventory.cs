namespace Shop.Stock;

public interface IInventory
{
    bool Reserve(string orderId);
    void Release(string orderId);
    int Available(string sku);
}
