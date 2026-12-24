/*
 * Starts Python. On Android it only exists as a library, but DROP runs every download in a process of its own.
 * DROP_PYTHON_HOME says where Python's files are. An option such as -I cannot tell it, because it ignores PYTHONHOME.
 */
#include <Python.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    char self[4096];
    ssize_t length = readlink("/proc/self/exe", self, sizeof self - 1);
    const char *home = getenv("DROP_PYTHON_HOME");
    PyConfig config;
    PyConfig_InitPythonConfig(&config);
    PyStatus status = PyConfig_SetBytesArgv(&config, argc, argv);
    if (!PyStatus_Exception(status) && home)
        status = PyConfig_SetBytesString(&config, &config.home, home);
    if (!PyStatus_Exception(status) && length > 0) {
        self[length] = 0;
        status = PyConfig_SetBytesString(&config, &config.executable, self);
    }
    if (!PyStatus_Exception(status))
        status = Py_InitializeFromConfig(&config);
    PyConfig_Clear(&config);
    if (PyStatus_Exception(status))
        Py_ExitStatusException(status);
    return Py_RunMain();
}
