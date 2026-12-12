import React, { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { dataService } from '../../lib/supabase';
import { MentorshipRequest } from '../../types';
import { Avatar } from '../../components/common/Avatar';
import { HeartHandshake, Calendar } from 'lucide-react';

/**
 * Student Corner: the student's own snapshot and the mentorship requests they
 * have sent. Mentors are found in the Doctors directory; webinars live in Events.
 */
export const StudentsPage: React.FC = () => {
  const { currentUser } = useAuth();
  const location = useLocation();
  const [requests, setRequests] = useState<MentorshipRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!currentUser?.id) {
      setLoading(false);
      return;
    }
    dataService
      .getMentorshipRequests(currentUser.id)
      .then((rows) => { if (active) setRequests(rows); })
      .catch((err) => console.error('Failed to load mentorship requests:', err))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [currentUser?.id]);

  const place = [currentUser?.institution || currentUser?.clinic_institution, currentUser?.city]
    .filter((x) => x && x !== 'Not specified')
    .join(' • ');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl font-serif font-bold text-brand-navy">Student Corner</h1>
        <div className="grid grid-cols-2 sm:flex gap-2">
          <Link
            to="/members"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-teal hover:bg-teal-700 text-white font-semibold text-xs shadow-xs transition"
          >
            <HeartHandshake className="w-3.5 h-3.5" />
            <span>Find mentors</span>
          </Link>
          <Link
            to="/events"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-slate-700 hover:bg-slate-100 border border-brand-border font-semibold text-xs transition"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Webinars & workshops</span>
          </Link>
        </div>
      </div>

      <div className="bg-white rounded-3xl p-5 sm:p-8 border border-slate-200 shadow-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <Avatar
              name={currentUser?.full_name || 'Student Member'}
              src={currentUser?.avatar_url}
              size="lg"
              verified={currentUser?.status === 'verified'}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-brand-navy break-words">{currentUser?.full_name}</h2>
                {(currentUser?.account_type || currentUser?.role) === 'student' && (
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    Student
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">{place || 'Add your college in your profile.'}</p>
            </div>
          </div>
          <Link
            to="/profile"
            className="px-4 py-2.5 bg-slate-50 hover:bg-slate-100 text-brand-navy rounded-xl text-xs font-semibold border border-slate-200 transition text-center"
          >
            Edit profile
          </Link>
        </div>
      </div>

      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-card space-y-4">
        <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <HeartHandshake className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-brand-navy">My mentorship requests ({requests.length})</h3>
          </div>
          <Link to="/members" className="text-xs font-semibold text-brand-teal hover:underline">
            Find mentors &rarr;
          </Link>
        </div>

        {!currentUser ? (
          <div className="text-center py-6 space-y-2">
            <p className="text-xs text-slate-500">Sign in to track your mentorship requests.</p>
            <Link
              to="/login"
              state={{ from: location }}
              className="inline-block px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs transition"
            >
              Sign in
            </Link>
          </div>
        ) : loading ? (
          <p className="text-xs text-slate-500 py-6 text-center">Loading…</p>
        ) : requests.length === 0 ? (
          <div className="text-center py-6 space-y-3">
            <p className="text-xs text-slate-500">No mentorship requests yet. Open a doctor's profile in the directory to ask for mentorship.</p>
            <Link
              to="/members"
              className="inline-block px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs transition"
            >
              Find mentors
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {requests.map((req) => (
              <div key={req.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <Avatar name={req.mentor_name} src={req.mentor_avatar} size="md" />
                  <div className="space-y-0.5 min-w-0">
                    <span className="text-xs font-bold text-brand-navy block">{req.mentor_name}</span>
                    {req.mentor_specialization && (
                      <p className="text-[11px] text-teal-700 font-medium">{req.mentor_specialization}</p>
                    )}
                    {req.goals && <p className="text-xs text-slate-600 line-clamp-2 italic">"{req.goals}"</p>}
                  </div>
                </div>
                <span
                  className={`self-start sm:self-auto text-xs font-bold px-3 py-1 rounded-full border ${
                    req.status === 'accepted'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : req.status === 'declined'
                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {req.status === 'accepted' ? 'Accepted' : req.status === 'declined' ? 'Declined' : 'Pending'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default StudentsPage;
