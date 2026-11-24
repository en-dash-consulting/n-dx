namespace Shop.Notifications;

public class Mailer
{
    public void Send(string to, string subject)
    {
        Deliver(Compose(to, subject));
    }

    public void Queue(string to) => Send(to, "queued");

    private string Compose(string to, string subject) => $"{to}: {subject}";

    private void Deliver(string message) { }
}
