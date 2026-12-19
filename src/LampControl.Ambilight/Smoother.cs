namespace LampControl.Ambilight;

/// <summary>
/// Temporal smoothing in OKLab with two modes. Calm: strong smoothing, tiny changes ignored (noise).
/// Follow: entered when the scene really changes (a large jump confirmed by a second frame); uses a short time
/// constant until the lamp has caught up, then returns to calm.
/// </summary>
internal sealed class Smoother
{
    const double TauMax = 3.0;
    const double Deadband = 0.010;
    const double Glitch = 0.20;
    const double EnterFollow = 0.20;
    const double LeaveFollow = 0.03;
    const double MaxStep = 0.25;

    Lab? _state;
    Lab _previousTarget;
    bool _follow;
    bool _pending;

    public Lab Step(Lab target, double elapsedSeconds, double smoothness)
    {
        double dt = Math.Clamp(elapsedSeconds, 0, MaxStep);

        if (_state is not Lab state || smoothness <= 0)
        {
            _state = target;
            _previousTarget = target;
            _follow = false;
            _pending = false;
            return target;
        }

        double jump = target.DistanceTo(_previousTarget);
        _previousTarget = target;
        double distance = target.DistanceTo(state);

        if (!_follow)
        {
            if (distance > EnterFollow)
            {
                if (jump > Glitch && !_pending)
                {
                    _pending = true; // the jump happened in this very frame: hold once, confirm on the next
                    return state;
                }
                _follow = true;
            }
            _pending = false;
        }
        else if (distance < LeaveFollow)
        {
            _follow = false;
        }

        if (!_follow && distance < Deadband) return state;

        double tau = _follow ? FollowTau(smoothness) : TauMax * Math.Pow(smoothness, 1.5);
        double alpha = tau < 1e-3 ? 1 : 1 - Math.Exp(-dt / tau);
        var next = new Lab(
            state.L + (target.L - state.L) * alpha,
            state.A + (target.A - state.A) * alpha,
            state.B + (target.B - state.B) * alpha);
        _state = next;
        return next;
    }

    public void Reset()
    {
        _state = null;
        _follow = false;
        _pending = false;
    }

    static double FollowTau(double smoothness) => 0.06 + 0.20 * smoothness;
}
